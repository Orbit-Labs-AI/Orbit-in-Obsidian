import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createComponentClasses } from "../../orbit-testkit/obsidian/components.mjs";
import { createClock } from "../../orbit-testkit/clock.mjs";

const require = createRequire(import.meta.url);
const Module = require("node:module");
const originalLoad = Module._load;
Module._load = function load(request, parent, isMain) {
  if (request === "obsidian") return { Platform: { isDesktopApp: true } };
  return originalLoad.call(this, request, parent, isMain);
};
globalThis.window ??= {
  setTimeout: (...args) => setTimeout(...args),
  clearTimeout: id => clearTimeout(id),
  addEventListener() {},
  removeEventListener() {},
};

const layoutModule = require("../src/layout-sync");
const { LayoutSync, sameTeamLayout, withTeamLayout, mergeRibbon, captureKey, readVerifiedLayout, rememberVerifiedLayout,
  VERIFIED_LAYOUT_STORAGE_KEY, TABS_APPLIED_STORAGE_KEY, TABS_SAVE_INTERVAL_MS, TABS_BLUR_SAVE_GAP_MS } = layoutModule;
const { place } = require("../../orbit-collab-core/store-layout");
const { OwnPlaces } = require("../../orbit-core/collab/own-places");
const accountFolder = login => `${place("accounts")}/${login}`;

const DEVICE = "0f8b1c2d-3e4f-4a5b-8c6d-7e8f9a0b1c2d";
const OTHER_DEVICE = "1a2b3c4d-5e6f-4a7b-9c8d-0e1f2a3b4c5d";

const leaf = (id, type, extra = {}, state = {}) => ({ id, type: "leaf", state: { type, state, ...extra } });
const teamLayout = () => ({
  left: { id: "L", type: "split", direction: "horizontal", width: 277, children: [
    { id: "T1", type: "tabs", dimension: 20, children: [leaf("a", "file-explorer", { icon: "lucide-folder-closed", title: "Files" }, { sortOrder: "alphabetical" }), leaf("b", "search", { icon: "lucide-search", title: "Search" })] },
    { id: "T2", type: "tabs", dimension: 80, children: [leaf("c", "split-explorer-middle", { icon: "folders", title: "文件夹" }, { splitPane: "middle" })] },
  ] },
  right: { id: "R", type: "split", direction: "horizontal", width: 291, children: [{ id: "T3", type: "tabs", children: [leaf("d", "orbit-notify-inbox", { icon: "bell", title: "Orbit 通知" })] }] },
  "left-ribbon": { hiddenItems: { "command-palette:Open command palette": false, "obsidian-git:Open Git source control": true, "orbit-notify:Orbit 通知": false, "orbit-projects:Orbit Projects": false } },
});
const deviceLayout = () => {
  const team = teamLayout();
  return {
    main: { id: "M", type: "split", children: [{ id: "MT", type: "tabs", children: [leaf("n1", "markdown", {}, { file: "Notes/A.md", mode: "source" })] }] },
    left: { ...team.left, id: "L2", width: 410, collapsed: true, children: team.left.children.map(node => ({ ...node, id: `${node.id}x`, dimension: (node.dimension || 50) + 7, currentTab: 1,
      children: node.children.map(item => ({ ...item, id: `${item.id}x`, state: { ...item.state, title: `${item.state.title}!`, icon: "x" } })) })) },
    right: { ...team.right, width: 333 },
    "left-ribbon": { hiddenItems: { "my-plugin:Mine": false, "command-palette:Open command palette": false, "obsidian-git:Open Git source control": true, "orbit-notify:Orbit 通知": false, "orbit-projects:Orbit Projects": false } },
    active: "n1x",
  };
};

function makeStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    values,
    loadLocalStorage: key => (values.has(key) ? JSON.parse(JSON.stringify(values.get(key))) : null),
    saveLocalStorage: (key, value) => { if (value) values.set(key, JSON.parse(JSON.stringify(value))); else values.delete(key); },
  };
}

function makeApp({ layout = deviceLayout(), stored = null, storage = makeStorage(), files = new Map(), layoutReady = false } = {}) {
  const calls = { changeLayout: [], reads: [], lists: [] };
  let live = layout;
  class Ribbon { onChange(byPerson) { calls.ribbon = (calls.ribbon || 0) + (byPerson ? 1 : 0); } }
  const { Events } = createComponentClasses(globalThis);
  class Workspace extends Events {
    getLayout() { return JSON.parse(JSON.stringify(live)); }
    async changeLayout(next) { calls.changeLayout.push(next); live = next; }
    async readWorkspaceFile() { calls.reads.push("workspace.json"); return JSON.parse(JSON.stringify(stored ?? live)); }
  }
  const workspace = Object.assign(new Workspace(), { layoutReady, leftRibbon: new Ribbon() });
  const app = {
    ...storage,
    workspace,
    vault: {
      configDir: ".obsidian",
      getAbstractFileByPath: path => (path === "Notes/A.md" || path === "Notes/B.md" ? { path } : null),
      adapter: {
        exists: async path => files.has(path) || [...files.keys()].some(file => file.startsWith(`${path}/`)),
        list: async folder => { calls.lists.push(folder); return { files: [...files.keys()].filter(path => path.startsWith(`${folder}/`)), folders: [] }; },
        read: async path => { calls.reads.push(path); if (!files.has(path)) throw new Error("missing"); return files.get(path); },
      },
    },
    plugins: { plugins: {} },
  };
  return { app, calls, storage, setLive: next => { live = next; } };
}

function makeConfig(overrides = {}) {
  const written = [];
  const problems = new Map();
  return {
    written,
    problems,
    config: {
      ready: true, role: "member", login: "alice", sync: { maintainers: ["maint"] }, git: {}, problems,
      isReloading: () => false, hasDrafts: () => false,
      trustedJson: async () => ({ schema: 1, by: "maint", ...teamLayout() }),
      teamPath: file => `Tools/obsidian/${file}`,
      serial: async task => task(),
      writeJson: async (file, value) => { written.push({ file, value }); },
      ...overrides,
    },
  };
}

function makeSync(appParts, configParts = makeConfig(), extra = {}) {
  let renders = 0;
  const plugin = { app: appParts.app, configSync: configParts.config, render() { renders++; }, saveEditors: async () => {}, engine: { state: { state: "synced" }, touch() {} }, places: new OwnPlaces(), ...extra };
  const sync = new LayoutSync(plugin);
  return { sync, plugin, renders: () => renders };
}

test("The team layout is compared without localized titles and icons, so another interface language converges", () => {
  const device = deviceLayout();
  assert.equal(sameTeamLayout(device, teamLayout()), true);
  device.left.children[0].children[0].state.title = "文件";
  device.left.children[0].children[0].state.icon = "lucide-files";
  assert.equal(sameTeamLayout(device, teamLayout()), true);
});

test("The team ribbon is compared only over the ids the team map lists, so a device with its own ribbon items converges", () => {
  const device = deviceLayout();
  device["left-ribbon"].hiddenItems = { "my-plugin:Mine": true, "命令面板:打开命令面板": false, ...device["left-ribbon"].hiddenItems };
  assert.equal(sameTeamLayout(device, teamLayout()), true);
  const hidden = deviceLayout();
  hidden["left-ribbon"].hiddenItems["obsidian-git:Open Git source control"] = false;
  assert.equal(sameTeamLayout(hidden, teamLayout()), false);
  const reordered = deviceLayout();
  reordered["left-ribbon"].hiddenItems = { "orbit-notify:Orbit 通知": false, "command-palette:Open command palette": false, "obsidian-git:Open Git source control": true };
  assert.equal(sameTeamLayout(reordered, teamLayout()), false);
});

test("Collapsing a sidebar, resizing it or choosing another tab of a group is no change of the team layout", () => {
  const before = deviceLayout(), after = deviceLayout();
  after.left.collapsed = false; after.left.width = 120; after.right.width = 500;
  after.left.children[1].dimension = 3; after.left.children[0].currentTab = 0;
  assert.equal(captureKey(before), captureKey(after));
  after.left.children[1].children.push(leaf("e", "bookmarks"));
  assert.notEqual(captureKey(before), captureKey(after));
});

test("Merging the team layout keeps the device's sidebar width, collapse state and main area, and takes the team's structure only where it differs", () => {
  const device = deviceLayout();
  device.left.children.pop();
  const merged = withTeamLayout(device, teamLayout());
  assert.equal(merged.left.width, 410);
  assert.equal(merged.left.collapsed, true);
  assert.deepEqual(merged.left.children.map(node => node.id), ["T1", "T2"]);
  assert.equal(merged.right, device.right, "a sidebar whose structure matches is left untouched, sizes included");
  assert.deepEqual(merged.main, device.main);
  assert.equal(merged.active, "n1x");
  assert.equal(sameTeamLayout(merged, teamLayout()), true);
  const fresh = withTeamLayout({ main: device.main }, teamLayout());
  assert.equal(fresh.left.width, 277, "a device without its own sidebar takes the team's width");
  assert.equal("collapsed" in fresh.left, false, "a team file captured while collapsed never collapses a member's sidebar");
});

test("The ribbon merge reorders and hides only the listed items, keeps the device's own items in their places and adds listed items the device lacks after the last listed one", () => {
  const device = { a: false, x: true, b: false, c: false };
  const team = { c: true, b: false, a: false, z: false };
  assert.deepEqual(Object.entries(mergeRibbon(device, team)), [["c", true], ["x", true], ["b", false], ["a", false], ["z", false]]);
  assert.deepEqual(Object.entries(mergeRibbon(null, { a: true })), [["a", true]]);
});

test("A team map that still lists Notify's or Board's language-dependent ribbon id governs the language-independent id of their new builds, in both directions", () => {
  const renamed = deviceLayout();
  renamed["left-ribbon"].hiddenItems = { "my-plugin:Mine": false, "command-palette:Open command palette": false, "obsidian-git:Open Git source control": true, "orbit-notify:Orbit Notify": false, "orbit-projects:Orbit Projects": false };
  assert.equal(sameTeamLayout(renamed, teamLayout()), true);
  renamed["left-ribbon"].hiddenItems["orbit-notify:Orbit Notify"] = true;
  assert.equal(sameTeamLayout(renamed, teamLayout()), false, "the team's flag for the old id applies to the new one");
  const merged = withTeamLayout(renamed, teamLayout());
  assert.deepEqual(Object.entries(merged["left-ribbon"].hiddenItems), [["my-plugin:Mine", false], ["command-palette:Open command palette", false], ["obsidian-git:Open Git source control", true], ["orbit-notify:Orbit Notify", false], ["orbit-projects:Orbit Projects", false]]);
  assert.equal(sameTeamLayout(merged, teamLayout()), true);
  const movedMap = teamLayout();
  movedMap["left-ribbon"].hiddenItems = { "command-palette:Open command palette": false, "obsidian-git:Open Git source control": true, "orbit-notify:Orbit Notify": false, "orbit-board:Orbit Board": true };
  const oldBuild = { "orbit-board:Open Orbit Board": false, "orbit-notify:Orbit notifications": false, "command-palette:Open command palette": false, "obsidian-git:Open Git source control": true };
  assert.deepEqual(Object.entries(mergeRibbon(oldBuild, movedMap["left-ribbon"].hiddenItems)), [["command-palette:Open command palette", false], ["obsidian-git:Open Git source control", true], ["orbit-notify:Orbit notifications", false], ["orbit-board:Open Orbit Board", true]]);
});

test("A device that kept both an old and a new spelling of one ribbon item gives both the team's flag and keeps every id", () => {
  const device = { "orbit-notify:Orbit 通知": true, x: false, "orbit-notify:Orbit notifications": true };
  assert.deepEqual(Object.entries(mergeRibbon(device, { "orbit-notify:Orbit Notify": false, x: false })), [["orbit-notify:Orbit 通知", false], ["x", false], ["orbit-notify:Orbit notifications", false]]);
});

const TEAM_RIBBON_OF_NEW_IDS = {
  "command-palette:Open command palette": false, "orbit-board:Orbit Board": false, "obsidian-git:Open Git source control": true,
  "orbit-notify:Orbit Notify": false, "orbit-projects:Orbit Projects": false, "workspaces:Manage workspace layouts": false,
};
const RIBBON_AFTER_AN_UPDATE = {
  "command-palette:Open command palette": false, "orbit-board:打开 Orbit 看板": false, "obsidian-git:Open Git source control": false,
  "orbit-notify:Orbit 通知": false, "workspaces:Manage workspace layouts": false, "orbit-board:Orbit Board": false,
  "orbit-notify:Orbit Notify": false, "orbit-projects:Orbit Projects": false,
};
const withRibbon = (layout, hiddenItems) => ({ ...layout, "left-ribbon": { hiddenItems: { ...hiddenItems } } });

test("A device that keeps a button's old id beside its new id reads the applied team ribbon as applied", () => {
  const team = withRibbon(teamLayout(), TEAM_RIBBON_OF_NEW_IDS), device = withRibbon(deviceLayout(), RIBBON_AFTER_AN_UPDATE);
  assert.equal(sameTeamLayout(device, team), false);
  const applied = withTeamLayout(device, team);
  assert.deepEqual(Object.entries(applied["left-ribbon"].hiddenItems).filter(([id]) => Object.hasOwn(TEAM_RIBBON_OF_NEW_IDS, id)), Object.entries(TEAM_RIBBON_OF_NEW_IDS));
  assert.equal(sameTeamLayout(applied, team), true);
  const hiddenUnderTheOldId = withRibbon(applied, { ...applied["left-ribbon"].hiddenItems, "orbit-notify:Orbit 通知": true });
  assert.equal(sameTeamLayout(hiddenUnderTheOldId, team), true, "the button's own id decides, not the id an older build gave it");
});

test("The capture leaves out an old id whose button the device shows under its new id, and keeps the old id of a device that has only that", () => {
  const applied = withTeamLayout(withRibbon(deviceLayout(), RIBBON_AFTER_AN_UPDATE), withRibbon(teamLayout(), TEAM_RIBBON_OF_NEW_IDS));
  assert.equal(captureKey(applied), captureKey(withRibbon(applied, TEAM_RIBBON_OF_NEW_IDS)));
  const olderBuild = { "command-palette:Open command palette": false, "orbit-notify:Orbit 通知": false };
  assert.notEqual(captureKey(withRibbon(applied, olderBuild)), captureKey(withRibbon(applied, { "command-palette:Open command palette": false })));
});

test("A maintainer's device whose ribbon keeps old ids beside the new ones does not rewrite a team layout that it shows, and writes only current ids", async () => {
  const team = withRibbon(teamLayout(), TEAM_RIBBON_OF_NEW_IDS);
  const live = withTeamLayout(withRibbon(deviceLayout(), RIBBON_AFTER_AN_UPDATE), team);
  const parts = makeApp({ layout: live, layoutReady: true, files: new Map([["Tools/obsidian/layout.json", "{}"]]) });
  const configParts = makeConfig({ role: "maintainer", login: "maint", trustedJson: async () => ({ schema: 1, by: "maint", ...team }) });
  const { sync } = makeSync(parts, configParts);
  sync.start();
  sync.startedAt = 0;
  sync.accountState = async () => null;
  sync.lastSidebarKey = "";
  await sync.capture();
  assert.equal(configParts.written.length, 0);
  const projectsHidden = JSON.parse(JSON.stringify(live));
  projectsHidden["left-ribbon"].hiddenItems["orbit-projects:Orbit Projects"] = true;
  parts.setLive(projectsHidden);
  await sync.capture();
  assert.equal(configParts.written.length, 1);
  assert.deepEqual(Object.entries(configParts.written[0].value["left-ribbon"].hiddenItems), Object.entries({ ...TEAM_RIBBON_OF_NEW_IDS, "orbit-projects:Orbit Projects": true }));
  sync.stop();
});

test("Before Obsidian reads its layout, the team sidebars verified in the last session are merged into it and nothing is rebuilt later", async () => {
  const storage = makeStorage();
  rememberVerifiedLayout(storage, teamLayout());
  const stored = deviceLayout();
  stored.left.children.pop();
  stored["left-ribbon"].hiddenItems["obsidian-git:Open Git source control"] = false;
  const parts = makeApp({ stored, storage });
  const { sync } = makeSync(parts);
  assert.equal(sync.preload(), true);
  const loaded = await parts.app.workspace.readWorkspaceFile();
  assert.equal(Object.hasOwn(parts.app.workspace, "readWorkspaceFile"), false, "the wrapper removes itself after Obsidian's one read");
  assert.equal(loaded.left.width, 410);
  assert.equal(loaded.left.collapsed, true);
  assert.equal(sameTeamLayout(loaded, teamLayout()), true);
  assert.equal(loaded["left-ribbon"].hiddenItems["obsidian-git:Open Git source control"], true);
  assert.deepEqual(Object.keys(loaded["left-ribbon"].hiddenItems)[0], "my-plugin:Mine");
  assert.deepEqual(loaded.main, stored.main);
  assert.deepEqual(sync.preloaded, { team: true, closed: false });
  assert.equal(parts.calls.changeLayout.length, 0);
});

test("A stored layout that already matches the team is returned as Obsidian read it", async () => {
  const storage = makeStorage();
  rememberVerifiedLayout(storage, teamLayout());
  const stored = deviceLayout();
  const parts = makeApp({ stored, storage });
  const { sync } = makeSync(parts);
  sync.preload();
  assert.deepEqual(await parts.app.workspace.readWorkspaceFile(), stored);
  assert.deepEqual(sync.preloaded, { team: false, closed: false });
});

test("Orbit Sync loaded after Obsidian read its layout never touches the layout", () => {
  const parts = makeApp({ layoutReady: true });
  const { sync } = makeSync(parts);
  assert.equal(sync.preload(), false);
  assert.equal(Object.hasOwn(parts.app.workspace, "readWorkspaceFile"), false);
});

test("Stopping before Obsidian read its layout puts Obsidian's own reader back", () => {
  const parts = makeApp();
  const { sync } = makeSync(parts);
  sync.preload();
  assert.equal(Object.hasOwn(parts.app.workspace, "readWorkspaceFile"), true);
  sync.stop();
  assert.equal(Object.hasOwn(parts.app.workspace, "readWorkspaceFile"), false);
});

test("A start never rebuilds the layout: a team layout that differs waits for the member's click, which applies it once", async () => {
  const live = deviceLayout();
  live.left.children.pop();
  const parts = makeApp({ layout: live, layoutReady: true });
  const { sync, renders } = makeSync(parts);
  sync.start();
  await sync.startup();
  assert.equal(parts.calls.changeLayout.length, 0);
  assert.equal(sync.pendingTeam, true);
  assert.equal(renders(), 1);
  assert.ok(readVerifiedLayout(parts.app), "the team layout read through the trust check is remembered for the next start");
  assert.equal(await sync.applyTeamNow(), true);
  assert.equal(parts.calls.changeLayout.length, 1);
  const applied = parts.calls.changeLayout[0];
  assert.equal(applied.left.width, 410);
  assert.deepEqual(applied.main, live.main);
  assert.equal(sync.pendingTeam, false);
  await sync.applyTeamNow();
  assert.equal(parts.calls.changeLayout.length, 1, "a layout that already matches is not applied again");
  sync.stop();
});

test("A team layout removed from the team is forgotten, so the next start merges nothing", async () => {
  const parts = makeApp({ layoutReady: true });
  rememberVerifiedLayout(parts.app, teamLayout());
  const { sync } = makeSync(parts, makeConfig({ trustedJson: async () => null }));
  await sync.refreshTeam();
  assert.equal(parts.storage.values.has(VERIFIED_LAYOUT_STORAGE_KEY), false);
  assert.equal(sync.pendingTeam, false);
});

test("A maintainer's collapse, resize or tab choice writes no team layout; a structural change does", async () => {
  const live = deviceLayout();
  const files = new Map([["Tools/obsidian/layout.json", "{}"]]);
  const parts = makeApp({ layout: live, layoutReady: true, files });
  const configParts = makeConfig({ role: "maintainer", login: "maint" });
  const { sync } = makeSync(parts, configParts);
  sync.start();
  sync.startedAt = 0;
  sync.accountState = async () => null;
  const changed = deviceLayout();
  changed.left.collapsed = false; changed.left.width = 100; changed.left.children[0].currentTab = 0;
  parts.setLive(changed);
  await sync.capture();
  assert.equal(configParts.written.length, 0);
  changed.left.children[1].children.push(leaf("e", "bookmarks"));
  parts.setLive(changed);
  await sync.capture();
  assert.equal(configParts.written.length, 1);
  assert.equal(configParts.written[0].value.left.children[1].children.length, 2);
  sync.stop();
});

test("A ribbon change on the device is captured without waiting for another layout change", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const parts = makeApp({ layoutReady: true });
  const { sync } = makeSync(parts);
  let captures = 0;
  sync.capture = async () => { captures++; };
  sync.start();
  parts.app.workspace.leftRibbon.onChange(false);
  t.mock.timers.tick(5000);
  assert.equal(captures, 0);
  parts.app.workspace.leftRibbon.onChange(true);
  t.mock.timers.tick(5000);
  assert.equal(captures, 1);
  sync.stop();
  assert.equal(Object.hasOwn(parts.app.workspace.leftRibbon, "onChange"), false, "stop puts the ribbon's own handler back");
});

test("An unusable team layout file stops neither the account's tab saves nor names a Git failure as an invalid file", async () => {
  const files = new Map([["Tools/obsidian/layout.json", "{"]]);
  const parts = makeApp({ layoutReady: true, files });
  const broken = makeConfig({ role: "maintainer", trustedJson: async () => undefined });
  const { sync } = makeSync(parts, broken);
  sync.start();
  sync.startedAt = 0; sync.lastSidebarKey = "before";
  let accountReads = 0;
  sync.accountState = async () => { accountReads++; return null; };
  await sync.capture();
  assert.match(broken.problems.get("layout"), /cannot be read or is invalid/);
  assert.equal(accountReads, 1);
  const failing = makeConfig({ role: "maintainer", trustedJson: async () => { throw new Error("git log timed out"); } });
  const second = makeSync(parts, failing).sync;
  second.start();
  second.startedAt = 0; second.lastSidebarKey = "before";
  second.accountState = async () => { accountReads++; return null; };
  await second.capture();
  assert.match(failing.problems.get("layout"), /could not be checked \(git log timed out\)/);
  assert.equal(accountReads, 2);
  sync.stop(); second.stop();
});

test("The account's tabs are saved at most every ten minutes while they change, after two minutes on leaving the window, and always on unload", async t => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  const parts = makeApp({ layoutReady: true });
  const { sync } = makeSync(parts);
  const saved = [];
  let stamp = 0;
  const state = { disposed: false, get: () => saved.at(-1) ?? null, set: (key, value) => { saved.push(value); }, stamp: () => ++stamp, dispose: async () => {} };
  sync.state = state;
  sync.accountState = async () => state;
  sync.start();
  sync.startedAt = 0;
  const capture = async () => { await sync.capture(); await sync.tabsSaving; };
  const changeTabs = file => { const next = deviceLayout(); next.main.children[0].children[0].state.state.file = file; parts.setLive(next); };
  changeTabs("Notes/A.md");
  await capture();
  assert.equal(saved.length, 1, "the first change after start is saved at once");
  changeTabs("Notes/B.md");
  await capture();
  assert.equal(saved.length, 1);
  t.mock.timers.tick(TABS_BLUR_SAVE_GAP_MS - 1);
  sync.onBlur();
  assert.equal(saved.length, 1);
  t.mock.timers.tick(1);
  sync.onBlur();
  await sync.tabsSaving;
  assert.equal(saved.length, 2, "leaving the window saves once two minutes have passed");
  changeTabs("Notes/A.md");
  await capture();
  t.mock.timers.tick(TABS_SAVE_INTERVAL_MS - 1);
  assert.equal(saved.length, 2);
  t.mock.timers.tick(1);
  await sync.tabsSaving;
  assert.equal(saved.length, 3, "the timer saves ten minutes after the last save");
  changeTabs("Notes/B.md");
  await capture();
  await sync.stop();
  assert.equal(saved.length, 4, "unloading saves what changed without waiting");
});

for (const [when, offset] of [["just now", 0], ["with the clock three days ahead", 3 * 86400000]]) {
  test(`Startup keeps this device's tabs when another computer saved its tabs ${when}`, async t => {
    const clock = createClock();
    clock.install(t);
    const saved = Date.now() - 1000, other = Date.now() + offset;
    const storage = makeStorage({ "orbit-sync-layout-account": "alice", "orbit-identity-device": DEVICE, [TABS_APPLIED_STORAGE_KEY]: String(saved) });
    const folder = accountFolder("alice"), remote = `${folder}/workspace--${OTHER_DEVICE}.json`;
    const otherMain = { id: "OM", type: "split", children: [{ id: "OT", type: "tabs", children: [leaf("o1", "markdown", {}, { file: "Notes/B.md" }), leaf("o2", "markdown", {}, { file: "Gone.md" })] }] };
    const fileOf = (device, at, main) => JSON.stringify({ schema: 1, namespace: "workspace", device, login: "alice", entries: { main: [{ main, active: "o1" }, at] } });
    const files = new Map([
      [remote, fileOf(OTHER_DEVICE, other, otherMain)],
      [`${folder}/workspace--${DEVICE}.json`, fileOf(DEVICE, saved, deviceLayout().main)],
    ]);
    const parts = makeApp({ storage, files }), { sync } = makeSync(parts);
    t.after(() => sync.stop());
    sync.preload();
    const loaded = await parts.app.workspace.readWorkspaceFile();
    assert.deepEqual(loaded.main, deviceLayout().main);
    assert.equal(loaded.active, deviceLayout().active);
    assert.deepEqual(parts.calls.lists, [], "layout loading never starts a race with the disk");
    assert.deepEqual(parts.calls.reads, ["workspace.json"]);
    sync.start();
    await sync.startup();
    assert.ok(parts.calls.reads.includes(remote));
    assert.equal(parts.calls.changeLayout.length, 0);
    assert.equal(storage.values.get(TABS_APPLIED_STORAGE_KEY), String(saved));
    if (offset) {
      assert.equal(sync.pendingTabs, null, "the account ignores a clock more than a day ahead");
      return;
    }
    assert.equal(sync.pendingTabs?.at, other);
    await sync.applyTabsNow();
    const opened = parts.calls.changeLayout[0];
    assert.deepEqual(opened.main.children[0].children.map(item => item.state.state.file), ["Notes/B.md"], "notes missing here are dropped");
    assert.equal(opened.active, "o1");
    assert.equal(storage.values.get(TABS_APPLIED_STORAGE_KEY), String(other));
    assert.equal(await sync.refreshTabs(), null, "tabs already opened are not offered again");
  });
}

test("Newer tabs of the account that arrive after the start wait for the member's click, which opens them once", async () => {
  const parts = makeApp({ layoutReady: true });
  const { sync, renders } = makeSync(parts);
  const otherMain = { id: "OM", type: "split", children: [{ id: "OT", type: "tabs", children: [leaf("o1", "markdown", {}, { file: "Notes/B.md" })] }] };
  const state = { device: DEVICE, entries: () => new Map([["main", { device: OTHER_DEVICE, at: 900, value: { main: otherMain, active: "o1" } }]]) };
  sync.accountState = async () => state;
  sync.start();
  await sync.startup();
  assert.equal(parts.calls.changeLayout.length, 0);
  assert.equal(sync.pendingTabs?.at, 900);
  assert.ok(renders() >= 1);
  assert.equal(await sync.applyTabsNow(), true);
  assert.equal(parts.calls.changeLayout.length, 1);
  assert.deepEqual(parts.calls.changeLayout[0].main.children[0].children.map(item => item.state.state.file), ["Notes/B.md"]);
  assert.equal(parts.calls.changeLayout[0].active, "o1");
  assert.equal(parts.storage.values.get(TABS_APPLIED_STORAGE_KEY), "900");
  assert.equal(sync.pendingTabs, null);
  assert.equal(await sync.refreshTabs(), null, "tabs once opened are not offered again");
  await assert.rejects(sync.applyTabsNow(), /no newer tabs/);
  sync.stop();
});

test("A search query or the note a pane follows is no change of the team layout", () => {
  const before = deviceLayout(), after = deviceLayout();
  after.left.children[0].children[1].state.state = { query: "tag:#plan", searchQuery: "x", showSearch: true };
  after.left.children[0].children[0].state.state = { ...after.left.children[0].children[0].state.state, file: "Notes/A.md" };
  assert.equal(captureKey(before), captureKey(after));
  assert.equal(sameTeamLayout(after, teamLayout()), true);
});

test("A second maintainer device never writes its old sidebars back over a pulled team layout", async () => {
  const live = deviceLayout();
  live.left.children.pop();
  const files = new Map([["Tools/obsidian/layout.json", "{}"]]);
  const parts = makeApp({ layout: live, layoutReady: true, files });
  const configParts = makeConfig({ role: "maintainer", login: "maint2" });
  const { sync } = makeSync(parts, configParts);
  sync.start();
  sync.startedAt = 0;
  sync.accountState = async () => null;
  await sync.capture();
  assert.equal(configParts.written.length, 0, "sidebars unchanged since the start are not this device's change");
  await sync.refreshTeam();
  assert.equal(sync.pendingTeam, true);
  const changed = deviceLayout();
  changed.left.children.pop();
  changed.right.children.push({ id: "T9", type: "tabs", children: [leaf("z", "outline")] });
  parts.setLive(changed);
  await sync.capture();
  assert.equal(configParts.written.length, 0, "while the pulled team layout waits, this device's sidebars are the old ones");
  sync.stop();
});

test("Apply now waits for a running sync, and a drag or unsaved text outside a note keeps the team layout pending with the reason", async () => {
  const live = deviceLayout();
  live.left.children.pop();
  const parts = makeApp({ layout: live, layoutReady: true });
  const order = [];
  let finish;
  const engine = { running: new Promise(resolve => { finish = resolve; }), busy: () => false, idle: async () => {}, state: { state: "syncing" } };
  let drafts = true;
  const { sync } = makeSync(parts, makeConfig({ hasDrafts: () => drafts }), { engine });
  const applying = sync.applyTeamNow().then(() => order.push("applied"), error => order.push(error.message));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(order, [], "the layout waits for the running cycle");
  engine.running.then(() => { engine.running = null; });
  finish();
  await applying;
  assert.deepEqual(order, ["Unsaved text is open outside a note; save or close it, then apply the team layout."]);
  assert.equal(sync.blocked, order[0]);
  assert.equal(parts.calls.changeLayout.length, 0);
  drafts = false;
  parts.app.dragManager = { draggable: {} };
  await assert.rejects(sync.applyTeamNow(), /A drag is in progress/);
  parts.app.dragManager = { draggable: null };
  assert.equal(await sync.applyTeamNow(), true);
  assert.equal(sync.blocked, "");
});

test("a team layout carries no tab-group sizes, and applying it keeps this device's sizes of the groups it shares", () => {
  const captured = layoutModule.sidebarsOf({
    left: { id: "L", type: "split", direction: "horizontal", width: 300, children: [{ id: "T1", type: "tabs", dimension: 70, children: [leaf("a", "file-explorer")] }, { id: "T2", type: "tabs", dimension: 30, children: [leaf("b", "search")] }] },
    right: { id: "R", type: "split", direction: "horizontal", children: [{ id: "T3", type: "tabs", dimension: 100, children: [leaf("c", "outline")] }] },
  });
  assert.equal(JSON.stringify(captured).includes("dimension"), false, "the captured file holds the structure but no size");
  const device = {
    left: { id: "L", type: "split", direction: "horizontal", width: 260, children: [{ id: "T1", type: "tabs", dimension: 35, children: [leaf("a", "file-explorer")] }] },
    right: { id: "R", type: "split", direction: "horizontal", children: [{ id: "T3", type: "tabs", dimension: 100, children: [leaf("c", "outline")] }] },
  };
  const olderTeamFile = {
    left: { id: "L", type: "split", direction: "horizontal", children: [{ id: "T1", type: "tabs", dimension: 70, children: [leaf("a", "file-explorer")] }, { id: "T2", type: "tabs", dimension: 30, children: [leaf("b", "search")] }] },
    right: { id: "R", type: "split", direction: "horizontal", children: [{ id: "T3", type: "tabs", children: [leaf("c", "outline")] }] },
  };
  const merged = withTeamLayout(device, olderTeamFile);
  assert.equal(merged.left.children.length, 2, "the team's structure arrives");
  assert.equal(merged.left.children[0].dimension, 35, "a group this device has keeps its own size");
  assert.equal(Object.hasOwn(merged.left.children[1], "dimension"), false, "a new group takes an equal share, never the maintainer's size");
  assert.equal(merged.left.width, 260);
});

test("A maintainer's sidebar change in the first seconds after the start reaches the team layout once the start is quiet, instead of being dropped", async t => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  const settle = async () => { for (let index = 0; index < 6; index++) await new Promise(resolve => setImmediate(resolve)); };
  const parts = makeApp({ layoutReady: true });
  const configParts = makeConfig({ role: "maintainer", login: "maint" });
  const { sync } = makeSync(parts, configParts);
  sync.accountState = async () => null;
  sync.start();
  const changed = deviceLayout();
  changed.right.children[0].children.push(leaf("g", "localgraph"));
  parts.setLive(changed);
  t.mock.timers.tick(1000);
  sync.onLayoutChange();
  t.mock.timers.tick(4000);
  await settle();
  assert.equal(configParts.written.length, 0, "nothing is captured while the start is quiet");
  t.mock.timers.tick(4000);
  await settle();
  assert.equal(configParts.written.length, 1, "the change is captured once the start is quiet");
  assert.match(JSON.stringify(configParts.written[0].value), /localgraph/);
  sync.stop();
});

for (const update of ["none", "before quit", "during startup"]) {
  test(`a maintainer who quits before capture keeps the new order unless the team has changed it (team update: ${update})`, async t => {
    const clock = createClock();
    clock.install(t);
    const storage = makeStorage(), files = new Map([["Tools/obsidian/layout.json", "{}"]]);
    let team = teamLayout();
    const config = makeConfig({ role: "maintainer", login: "maint", trustedJson: async () => ({ schema: 1, ...team }) });
    const first = makeApp({ storage, files });
    const running = makeSync(first, config).sync;
    running.start();
    await running.refreshTeam();
    const saved = deviceLayout();
    saved.left.children[0].children.reverse();
    first.setLive(saved);
    running.onLayoutChange();
    const newer = teamLayout();
    newer.right.children[0].children.push(leaf("g", "localgraph"));
    if (update === "before quit") { team = newer; await running.refreshTeam(); }
    running.stop();
    const parts = makeApp({ stored: saved, storage, files });
    const { plugin, sync } = makeSync(parts, config);
    t.after(() => sync.stop());
    plugin.configSync = null;
    sync.preload();
    const loaded = await parts.app.workspace.readWorkspaceFile();
    assert.equal(sameTeamLayout(loaded, update === "before quit" ? newer : saved), true);
    parts.setLive(loaded);
    plugin.configSync = config.config;
    sync.accountState = async () => null;
    sync.start();
    await sync.refreshTeam();
    if (update === "during startup") team = newer;
    await clock.advance(9000);
    assert.equal(config.written.length, update === "none" ? 1 : 0);
    if (update === "none") assert.equal(sameTeamLayout(config.written[0].value, saved), true);
    assert.equal(sync.pendingTeam, update === "during startup");
  });
}

function quittingDevice(t, { places = new OwnPlaces(), older = null } = {}) {
  const clock = createClock(), files = new Map(), file = `${accountFolder("alice")}/workspace--${DEVICE}.json`;
  clock.install(t);
  if (older) files.set(file, JSON.stringify({ schema: 1, namespace: "workspace", device: DEVICE, login: "alice", entries: { main: [{ main: older, active: "" }, Date.now() - 1000] } }));
  const storage = makeStorage({ "orbit-identity-device": DEVICE });
  const parts = makeApp({ files, storage, layoutReady: true });
  const { sync, plugin } = makeSync(parts, makeConfig(), { places });
  const { workspace, vault } = parts.app;
  vault.adapter.mkdir = async () => {};
  vault.adapter.write = async (path, text) => files.set(path, text);
  const quit = () => {
    const waits = [];
    workspace.trigger("quit", { add: run => waits.push(run()) });
    return waits;
  };
  const show = (...names) => {
    const next = deviceLayout();
    next.main.children[0].children = names.map(name => leaf(name, "markdown", {}, { file: name }));
    next.main.children[0].currentTab = names.length - 1;
    parts.setLive(next);
    workspace.trigger("layout-change");
  };
  sync.start();
  t.after(() => sync.stop());
  return { clock, sync, plugin, show, quit, storage, text: () => files.get(file) || "", files };
}

for (const delay of [0, 4000]) test(`quitting saves the last account tabs without waiting for the next capture or ten-minute save (after ${delay} ms)`, async t => {
  const { clock, sync, show, quit, text, storage } = quittingDevice(t);
  await clock.advance(9000);
  assert.equal(quit().length, 0);
  show("Notes/A.md");
  await clock.advance(5500);
  assert.match(text(), /Notes\/A\.md/);
  await clock.advance(360000);
  show("Notes/B.md");
  await clock.advance(delay);
  assert.doesNotMatch(text(), /Notes\/B\.md/);
  const waits = quit();
  assert.equal(waits.length, 1);
  await Promise.all(waits);
  assert.match(text(), /Notes\/B\.md/);
  assert.equal(Number(storage.values.get(TABS_APPLIED_STORAGE_KEY)), JSON.parse(text()).entries.main[1]);
  sync.stop();
  assert.equal(quit().length, 0);
});

test("a first change just before quitting saves the tabs even when their store has not opened", async t => {
  const { clock, show, quit, text } = quittingDevice(t);
  await clock.advance(9000);
  show("Notes/B.md");
  await Promise.all(quit());
  assert.match(text(), /Notes\/B\.md/);
});

test("a pending capture does not save tabs for an account that changed before quitting", async t => {
  const { clock, show, quit, plugin, files } = quittingDevice(t);
  await clock.advance(9000);
  show("Notes/A.md");
  await clock.advance(5500);
  show("Notes/B.md");
  await clock.advance(4000);
  plugin.configSync.login = "other";
  await Promise.all(quit());
  assert.doesNotMatch([...files.values()].join(""), /Notes\/B\.md/);
});

const placesOfTeam = () => new OwnPlaces({ folder: () => "Local", ignored: async paths => paths.filter(path => path.startsWith("Scratch/")) });
const tabsIn = text => { const [group] = JSON.parse(text).entries.main[0].main.children; return [group.children.map(({ state }) => state.state.file), group.currentTab]; };

test("tabs of pages that stay on this device are left out of the saved tabs, and the chosen tab stays the chosen one", async t => {
  const { clock, show, text } = quittingDevice(t, { places: placesOfTeam() });
  await clock.advance(9000);
  show("私有/one.md", "Local/two.md", "Notes/A.md", "Scratch/three.md", "Notes/B.md");
  await clock.advance(5500);
  assert.deepEqual(tabsIn(text()), [["Notes/A.md", "Notes/B.md"], 1]);
});

test("no tabs are saved while nobody can say which pages stay on this device, and they are saved two minutes after an answer is possible", async t => {
  const places = placesOfTeam(), { ignored } = places, { clock, show, text } = quittingDevice(t, { places });
  await clock.advance(9000);
  places.ignored = async () => { throw new Error("Git is busy."); };
  show("Scratch/three.md", "Notes/A.md");
  await clock.advance(5500);
  assert.equal(text(), "");
  places.ignored = ignored;
  await clock.advance(TABS_BLUR_SAVE_GAP_MS + 2000);
  assert.deepEqual(tabsIn(text()), [["Notes/A.md"], 0]);
});

for (const [open, left] of [[["Local/two.md", "Notes/A.md"], ["Notes/A.md"]], [["Local/two.md"], null]]) {
  test(`the next save takes back the names that an older build saved (open now: ${open.join(", ")})`, async t => {
    const main = deviceLayout().main;
    main.children[0].children = ["Local/two.md", "Scratch/three.md"].map(name => leaf(name, "markdown", {}, { file: name }));
    const { clock, show, text } = quittingDevice(t, { places: placesOfTeam(), older: main });
    await clock.advance(9000);
    assert.match(text(), /two\.md/);
    show(...open);
    await clock.advance(5500);
    assert.doesNotMatch(text(), /two|three/);
    if (left) assert.deepEqual(tabsIn(text())[0], left); else assert.equal(JSON.parse(text()).entries.main[0], null);
  });
}

test("Obsidian waits at quitting for tabs whose pages are still being checked", async t => {
  const places = placesOfTeam(), { clock, show, quit, text } = quittingDevice(t, { places });
  let answer;
  places.ignored = () => new Promise(resolve => { answer = () => resolve([]); });
  await clock.advance(9000);
  show("Notes/A.md");
  await clock.advance(4500);
  const waits = quit();
  assert.equal(waits.length, 1);
  answer();
  await Promise.all(waits);
  assert.deepEqual(tabsIn(text()), [["Notes/A.md"], 0]);
});

test("quitting while the pages of the last tabs are still being checked saves them even when the layout has changed again without new tabs", async t => {
  const places = placesOfTeam(), { clock, show, quit, text } = quittingDevice(t, { places }), answers = [];
  places.ignored = () => new Promise(resolve => { answers.push(() => resolve([])); });
  await clock.advance(9000);
  show("Notes/A.md");
  await clock.advance(4500);
  show("Notes/A.md");
  const waits = quit();
  places.ignored = async () => [];
  assert.equal(answers.length, 1);
  answers[0]();
  await Promise.all(waits);
  assert.deepEqual(tabsIn(text()), [["Notes/A.md"], 0]);
});

test("the team layout names no page that a maintainer has open: neither a panel's title nor its state says which page it shows", async () => {
  const layout = deviceLayout(), config = makeConfig({ role: "maintainer", login: "maint", trustedJson: async () => null });
  layout.left.children[0].children.push(
    leaf("e", "localgraph", { icon: "git-fork", title: "Graph of Diary" }, { file: "私有/Diary.md", options: {} }),
    leaf("f", "orbit-changes", { icon: "git-compare", title: "Changes to Diary" }, { path: "私有/Diary.md", since: "" }),
  );
  const { sync } = makeSync(makeApp({ layout, layoutReady: true }), config);
  await sync.captureTeam(layout);
  const [{ value }] = config.written, panels = value.left.children[0].children;
  assert.doesNotMatch(JSON.stringify(value), /Diary/);
  assert.deepEqual(panels.slice(-2).map(({ state }) => state.title), ["localgraph", "orbit-changes"]);
  assert.equal(panels[0].state.title, "Files!");
  const other = deviceLayout();
  other.left.children[0].children.push(leaf("e", "localgraph", {}, { file: "Notes/A.md", options: {} }), leaf("f", "orbit-changes", {}, { path: "Notes/A.md", since: "" }));
  assert.equal(captureKey(other), captureKey(layout), "another page in these panels is no change of the team layout");
});
