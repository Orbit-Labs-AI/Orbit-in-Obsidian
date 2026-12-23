import test from "node:test";
import assert from "node:assert/strict";

import { sidebarWith } from "../../orbit-testkit/obsidian/file-explorer.mjs";
import { createDevice, DATA_FILE, PANES, PLUGIN_ID, team } from "./vault-device.mjs";

const FOLDED = "split-explorer-pane-folded";
const SHARES = { upper: 19.78, middle: 34.19, agent: 46.04 };
const FRESH = { "split-explorer-device": null, "split-explorer-set-up": null };
const TWO_GROUPS = "Alpha\n\nBeta";

async function sidebar(t, { panes = ["upper", "middle", "agent"], settings = {}, coreOnly = true, onProgram, early = false, ...options } = {}) {
  const counts = { created: 0, detached: 0, sized: 0, saved: 0 };
  const scheduled = [];
  const d = await createDevice({
    files: { "Alpha/a.md": "a", "Beta/Inner/b.md": "b", "Gamma/g.md": "g" }, coreOnly, closed: true, settings,
    layout: sidebarWith(...panes.map(pane => [PANES[pane], SHARES[pane]])), ...options,
    onProgram(device) {
      const { app } = device;
      const { workspace } = app;
      const { WorkspaceLeaf, WorkspaceSplit } = workspace.classes;
      let splitting = false;
      const count = (target, name, key) => {
        const original = target[name];
        target[name] = function (...args) {
          if (key !== "sized" || !splitting) counts[key] += 1;
          splitting ||= key === "created";
          try { return original.apply(this, args); } finally { if (key === "created") splitting = false; }
        };
      };
      count(workspace, "createLeafBySplit", "created");
      count(workspace, "requestSaveLayout", "saved");
      count(WorkspaceLeaf.prototype, "detach", "detached");
      count(WorkspaceSplit.prototype, "setDimension", "sized");
      workspace.on("layout-ready", () => { counts.sized = 0; });
      const { startupScheduler, STARTUP_REGISTRY_KEY } = device.source("orbit-core/runtime/startup.js");
      const scheduler = startupScheduler(app);
      Object.defineProperty(app, STARTUP_REGISTRY_KEY, { configurable: true, value: {
        ...scheduler, schedule(work, asked) { scheduled.push([asked.priority, asked.label]); return scheduler.schedule(work, asked); },
      } });
      onProgram?.(device, scheduled);
    },
  });
  t.after(() => d.dispose());
  await d.open({ early });
  const groups = () => d.app.workspace.leftSplit.children;
  const taken = () => { const now = { ...counts }; for (const key of Object.keys(counts)) counts[key] = 0; return now; };
  return {
    d, scheduled, groups, taken, group: pane => d.view(pane).leaf.parent,
    shares: () => groups().map(group => group.dimension),
    layoutChange: () => d.app.workspace.trigger("layout-change"),
    async teamSettings(change) {
      d.disk.outside.write(DATA_FILE, JSON.stringify({ ...d.plugin.settings, ...change }));
      await d.on(d.plugin.onExternalSettingsChange());
      await d.settle();
    },
    close: pane => d.on(d.view(pane).leaf.detach()),
    open: () => Object.keys(PANES).filter(pane => d.view(pane)),
  };
}

async function started(d) {
  for (let step = 0; !d.plugin.tidying; step += 1) {
    assert.ok(step < 200, "Split View starts soon after the layout");
    await d.clock.next();
  }
}

const untouched = { created: 0, detached: 0, sized: 0, saved: 0 };

test("Split View never changes Obsidian's stored pane sizes: folding, unfolding, a divider drag, layout changes and turning the split back on", async t => {
  const { d, group, shares, taken, layoutChange } = await sidebar(t, { settings: { switcher: TWO_GROUPS } });
  assert.deepEqual(shares(), Object.values(SHARES));
  taken();
  const agent = group("agent");
  const folds = [agent.containerEl.hasClass(FOLDED)];
  for (const folded of [false, true]) {
    d.plugin.setAgentFolded(folded);
    folds.push(agent.containerEl.hasClass(FOLDED));
    layoutChange();
  }
  assert.deepEqual(folds, [true, false, true], "folding is a class on the Agent group");
  assert.deepEqual(taken(), untouched);
  assert.deepEqual(shares(), Object.values(SHARES));
  assert.equal(d.app.loadLocalStorage("split-explorer-agent-height"), null, "no height is stored for unfolding");

  group("middle").setDimension(30.5);
  agent.setDimension(49.72);
  taken();
  layoutChange();
  d.plugin.setAgentFolded(false);
  d.plugin.setAgentFolded(true);
  await d.on(d.plugin.setSplitOff(false));
  assert.deepEqual(taken(), untouched, "only the divider drag set sizes; turning the split on with its panes present creates none");
  assert.deepEqual(shares(), [19.78, 30.5, 49.72]);
  await d.on(d.plugin.setSplitOff(true));
  assert.deepEqual(taken(), { ...untouched, detached: 2 });
  assert.deepEqual(shares(), [19.78]);
});

test("a synced settings change never creates, detaches or sizes a pane", async t => {
  const { d, taken, teamSettings } = await sidebar(t, { panes: ["upper", "agent"], settings: { switcher: "Alpha" } });
  taken();
  for (const change of [{ switcher: TWO_GROUPS }, { position: "above" }, { layout: "lists" }, { layout: "panes" }]) await teamSettings(change);
  assert.equal(d.plugin.settings.switcher, TWO_GROUPS);
  assert.deepEqual(taken(), untouched);
});

test("with the middle pane closed, the upper pane lists every switcher folder, so nothing is hidden", async t => {
  const { d, close } = await sidebar(t, { settings: { switcher: TWO_GROUPS } });
  const folders = pane => [...d.view(pane).containerEl.querySelectorAll(".split-explorer-switch")].map(el => el.dataset.scope);
  assert.deepEqual([folders("upper"), folders("middle")], [["Alpha"], ["Beta", "Gamma"]]);
  await close("middle");
  assert.deepEqual(folders("upper"), ["Alpha", "Beta", "Gamma"]);
});

test("onload registers its views and commands, then reads settings, rules and the store in one batch, and starts through the startup scheduler", async t => {
  const asked = [];
  const gate = Promise.withResolvers();
  const seen = Promise.withResolvers();
  const state = ({ app }) => ({
    views: ["agent", "middle"].filter(pane => app.viewRegistry.getViewCreatorByType(PANES[pane])).length,
    commands: Object.keys(app.commands.commands).filter(id => id.startsWith(PLUGIN_ID)).length >= 9,
    tabs: app.setting.pluginTabs.length,
  });
  let before = null;
  let callbacks = 0;
  const { d } = await sidebar(t, {
    coreOnly: false,
    onProgram(device, scheduled) {
      const { vault, workspace } = device.app;
      const { adapter } = vault;
      const onLayoutReady = workspace.onLayoutReady.bind(workspace);
      const load = vault.load.bind(vault);
      workspace.onLayoutReady = work => { callbacks += 1; onLayoutReady(work); };
      vault.load = () => { before.push(state(device).tabs, callbacks, scheduled[0]); seen.resolve(); return load(); };
      for (const name of ["read", "exists"]) {
        const original = adapter[name];
        adapter[name] = async (path, ...rest) => { asked.push(path); await gate.promise; return original(path, ...rest); };
      }
      device.clock.setTimeout(() => {
        const probed = device.disk.log.some(({ op, path }) => op === "readdir" && path === "/");
        before = [state(device), [...asked, ...(probed ? ["the store"] : [])], [...scheduled]];
        gate.resolve();
      }, 50);
    },
  });
  await seen.promise;
  const [registered, batch, tasks, tabs, own, first] = before;
  assert.deepEqual(registered, { views: 2, commands: true, tabs: 0 }, "before the first read settles");
  assert.deepEqual(batch, [DATA_FILE, ".split-explorer", "the store"], "all three are asked for before the first answer");
  assert.deepEqual(tasks, []);
  assert.deepEqual([tabs, own, first], [1, 0, ["visible", "split-explorer:start"]], "no layout-ready callback of its own");
  assert.ok(d.plugin.splitActive);
});

test("start creates no pane and sizes nothing; with the Agent pane missing the split stays off, so no Agent item is hidden", async t => {
  const { d, taken } = await sidebar(t, { panes: ["upper", "middle"], settings: { switcher: TWO_GROUPS, rules: ["/Alpha"] } });
  assert.deepEqual(taken(), untouched);
  assert.equal(d.plugin.splitActive, false);
  assert.equal(d.plugin.viewSection(d.view("upper")), null);
  assert.ok(d.row("Alpha"), "Files lists every item while the Agent pane is missing");
});

test("a new device opens the panes once, at idle, without sizing them", async t => {
  const { d, open, taken, scheduled } = await sidebar(t, { panes: ["upper"], storage: FRESH, settings: { switcher: TWO_GROUPS }, early: true });
  await started(d);
  assert.equal(taken().created, 0, "nothing is created while Obsidian starts");
  assert.ok(scheduled.some(([priority, label]) => priority === "idle" && label === "split-explorer:set-up"));
  await d.clock.advance(5000);
  assert.deepEqual(open(), ["upper", "middle", "agent"]);
  assert.deepEqual(taken(), { ...untouched, created: 2 });
  assert.equal(d.app.loadLocalStorage("split-explorer-set-up"), "1");
  assert.equal(d.plugin.splitActive, true);
  await d.restart();
  assert.deepEqual(open(), ["upper"], "the device was set up once; later starts never create panes");
  assert.equal(taken().created, 0);
});

test("on a new device, the team's settings that arrive after its set-up, in its first session, open the panes they ask for once", async t => {
  const { d, open, close, taken, teamSettings } = await sidebar(t, { panes: ["upper"], storage: FRESH, settings: null });
  assert.deepEqual(open(), ["upper", "agent"], "the built-in settings list no folder for the middle pane");
  await teamSettings({ switcher: TWO_GROUPS });
  assert.deepEqual(open(), ["upper", "middle", "agent"], "the team's switcher gives the middle pane its folders");
  assert.equal(taken().created, 2);
  await close("middle");
  taken();
  await teamSettings({ switcher: TWO_GROUPS + "\n\nGamma" });
  assert.deepEqual(open(), ["upper", "agent"], "a later team change creates nothing");
  assert.deepEqual(taken(), untouched);
  assert.equal(d.plugin.settings.switcher, TWO_GROUPS + "\n\nGamma");
});

test("the team's settings open no pane on a device with settings of its own, after a restart, or once the member closed the Agent pane", async t => {
  const own = await sidebar(t, { panes: ["upper"], storage: FRESH, settings: { layout: "panes" } });
  assert.deepEqual(own.open(), ["upper", "agent"]);
  await own.teamSettings({ switcher: TWO_GROUPS });
  assert.deepEqual(own.open(), ["upper", "agent"], "settings of its own: the set-up was the device's only pane creation");

  const again = await sidebar(t, { panes: ["upper"], storage: FRESH, settings: null });
  await again.d.restart();
  again.taken();
  await again.teamSettings({ switcher: TWO_GROUPS });
  assert.deepEqual(again.open(), ["upper"], "a later session of the device creates no pane");
  assert.equal(again.taken().created, 0);

  const closed = await sidebar(t, { panes: ["upper"], storage: FRESH, settings: null });
  await closed.close("agent");
  await closed.teamSettings({ switcher: TWO_GROUPS });
  assert.deepEqual(closed.open(), ["upper"], "the member turned the split off by closing the Agent pane");
});

test("Files loaded after startup gets one sorting and creation hook even with the split off, and unload restores both", async t => {
  const layout = sidebarWith("search");
  layout.left.children[0].children.push({ type: "leaf", state: { type: PANES.upper } });
  const { d, layoutChange } = await sidebar(t, {
    layout, storage: { "split-explorer-off": "1" }, settings: { hiddenExtensions: ["json"] },
    files: { "Work/2026-01-01 old.md": "", "Work/2026-02-01 new.md": "", "Work/cache.json": "{}" },
  });
  const { prototype } = d.host.explorer.View;
  const { getSortedFolderItems, createAbstractFile } = prototype;
  const [leaf] = d.app.workspace.getLeavesOfType(PANES.upper);
  assert.equal(leaf.isDeferred, true);
  assert.equal(d.plugin.patched, false);
  await d.on(d.app.workspace.revealLeaf(leaf));
  const wrapped = prototype.createAbstractFile;
  assert.ok(wrapped !== createAbstractFile);
  layoutChange();
  assert.ok(prototype.createAbstractFile === wrapped);
  assert.deepEqual(leaf.view.getSortedFolderItems(d.item("Work")).map(row => row.file.name), ["2026-02-01 new.md", "2026-01-01 old.md"]);
  d.plugin.createRefusal = () => "protected";
  await d.on(leaf.view.createAbstractFile("file", d.item("Work"), false));
  assert.deepEqual(d.paths().filter(path => path.includes("Untitled")), []);
  await d.on(d.host.unload(PLUGIN_ID));
  assert.ok(prototype.getSortedFolderItems === getSortedFolderItems);
  assert.ok(prototype.createAbstractFile === createAbstractFile);
});

test("start patches the explorer first, keeps going when a phase throws, and leaves history, hidden items and set-up for idle", async t => {
  t.mock.method(console, "error", () => {});
  const reports = [];
  const { d, scheduled } = await sidebar(t, {
    early: true, files: { "Alpha/a.md": "a", ".split-explorer-history/2026-11-aaaaaaaa.jsonl": "" },
    onProgram({ plugin }) {
      plugin.suite = { report: (level, event) => reports.push([level, event]) };
      plugin.registerEvents = () => { throw new Error("events failed"); };
    },
  });
  const listings = () => d.disk.log.filter(({ op, path }) => op === "readdir" && path.startsWith(".split-explorer-history")).length;
  await started(d);
  assert.ok(d.plugin.patched);
  assert.equal(d.plugin.splitActive, true, "the split is applied after the failed phase");
  assert.deepEqual(reports, [["error", "start.events"]]);
  assert.deepEqual(scheduled.filter(([priority]) => priority === "idle").map(([, label]) => label).sort(), ["split-explorer:hidden", "split-explorer:history", "split-explorer:iconic", "split-explorer:set-up"]);
  assert.equal(listings(), 0, "no history listing before idle");
  await d.clock.advance(5000);
  assert.ok(listings() > 0);
});

test("the history tidy that the suites wait for settles without an error when Split View unloads before Obsidian is idle", async t => {
  const { d } = await sidebar(t, { early: true, files: { "Alpha/a.md": "a", ".split-explorer-history/2026-11-aaaaaaaa.jsonl": "" } });
  await started(d);
  const { tidying } = d.plugin;
  await d.on(d.host.unload(PLUGIN_ID));
  assert.equal(await d.on(tidying), undefined);
  await d.clock.advance(5000);
  assert.deepEqual(d.disk.log.filter(({ op, path }) => op === "readdir" && path.startsWith(".split-explorer-history")), [], "nothing is tidied after unload");
});

test("an Iconic repaint that is still waiting is cancelled when its pane closes and when Split View unloads", async t => {
  let list = null;
  let paints = 0;
  const iconic = { fileIconManager: { refreshChildIcons: (_, rows) => { if (rows.some(row => list?.contains(row))) paints += 1; }, refreshIcons() {} }, getFileItems: () => [] };
  for (const [what, end] of [["closed", ({ close }) => close("agent")], ["unloaded", ({ d }) => d.on(d.host.unload(PLUGIN_ID))], ["left alone", async () => {}]]) {
    const made = await sidebar(t, { plugins: { iconic }, settings: { rules: ["/Alpha"] } });
    const { d } = made;
    list = d.view("agent").navFileContainerEl.querySelector(":scope > div");
    await d.clock.advance(1000);
    paints = 0;
    list.appendChild(d.dom.window.createDiv("tree-item"));
    await d.clock.settle();
    await end(made);
    await d.clock.advance(1000);
    assert.equal(paints > 0, what === "left alone", what);
  }
});

test("a store probe that throws leaves Split View loaded, with the history in its legacy place", async t => {
  t.mock.method(console, "error", () => {});
  const reports = [];
  const { d } = await sidebar(t, { onProgram({ plugin }) {
    plugin.suite = { findStore: async () => { throw new TypeError("no store"); }, report: (level, event) => reports.push([level, event]) };
  } });
  assert.deepEqual(reports, [["warn", "history.store"]]);
  assert.equal(d.plugin.historyStore, null);
  assert.equal(d.app.setting.pluginTabs.length, 1);
  await d.on(d.plugin.saveSnapshot("here"));
  assert.deepEqual(d.paths().filter(path => path.endsWith(".jsonl")), [".split-explorer-history/2026-11-aaaaaaaa.jsonl"]);
});

test("command names follow the language that the saved settings choose", async t => {
  const name = async language => {
    const { d } = await sidebar(t, { settings: { language } });
    const { STRINGS, getT } = d.source("orbit-core/split-explorer/strings-core.js");
    assert.ok(getT() === STRINGS[language]);
    return [d.app.commands.commands[PLUGIN_ID + ":undo-last-change"].name, "Orbit Split View: " + STRINGS[language].undoLast];
  };
  const [[english, wanted], [chinese, gewollt]] = [await name("en"), await name("zh")];
  assert.deepEqual([english, chinese], [wanted, gewollt]);
  assert.notEqual(english, chinese);
});

test("the Delete key refuses a top-level folder also while the split is off; other refusals apply while it is on", async t => {
  const { d, identity } = await team(t);
  const { tree, fileItems } = d.view("upper");
  const remove = async path => {
    await d.reveal(path);
    tree.setFocusedItem(fileItems[path]);
    await d.on(Promise.resolve(tree.handleDeleteSelectedItems({ preventDefault() {} })));
    await d.settle();
    return Boolean(d.item(path));
  };
  identity.state.rules = { "Work/": { owners: ["ann"], editors: [] } };
  assert.equal(await remove("Work/a.md"), true);
  assert.match(d.lastNotice(), /ann/);
  await d.on(d.plugin.setSplitOff(true));
  assert.equal(await remove("Other"), true);
  assert.match(d.lastNotice(), /Top-level/);
  assert.equal(await remove("Work/a.md"), false);
});

test("a folded Agent pane loses its folded look once its leaf moves into a shared tab group, which does not fold", async t => {
  const { d, group, layoutChange } = await sidebar(t);
  const old = group("agent");
  assert.ok(old.containerEl.hasClass(FOLDED));
  const upper = group("upper");
  const { leaf } = d.view("agent");
  old.children.splice(old.children.indexOf(leaf), 1);
  upper.children.push(leaf);
  leaf.parent = upper;
  upper.containerEl.appendChild(leaf.containerEl);
  old.remove();
  layoutChange();
  assert.equal(old.containerEl.hasClass(FOLDED), false);
  assert.equal(old.containerEl.style.getPropertyValue("--split-explorer-folded-height"), "");
  assert.equal(upper.containerEl.hasClass(FOLDED), false);
});
