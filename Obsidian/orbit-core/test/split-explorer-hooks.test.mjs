import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { loadOrbitModule } from "./helpers/kit-dom.mjs";

class TAbstractFile {}
class TFile extends TAbstractFile {}
class TFolder extends TAbstractFile {
  isRoot() { return this.path === "/"; }
}
class FileSystemAdapter {}
class FuzzySuggestModal {}

const OBSIDIAN = {
  TFile, TFolder, FileSystemAdapter, FuzzySuggestModal,
  debounce: fn => fn,
  normalizePath: path => path,
  moment: { locale: () => "en" },
};

const NO_GUARD = { refusalIn: () => null, creating: run => run() };

function loadHooks() {
  return loadOrbitModule("split-explorer/obsidian-hooks.js", { obsidian: OBSIDIAN });
}

const { Classifier } = loadOrbitModule("split-explorer/classifier.js", { obsidian: OBSIDIAN });
const { revealHidden } = loadOrbitModule("split-explorer/hidden.js", { obsidian: OBSIDIAN });

function vault(paths) {
  const root = Object.assign(new TFolder(), { path: "/", name: "", children: [], parent: null });
  const items = new Map([["/", root]]);
  const add = (path, folder) => {
    if (items.has(path)) return items.get(path);
    const slash = path.lastIndexOf("/");
    const parent = slash < 0 ? root : add(path.slice(0, slash), true);
    const name = path.slice(slash + 1);
    const item = folder
      ? Object.assign(new TFolder(), { path, name, children: [], parent })
      : Object.assign(new TFile(), { path, name, basename: name.replace(/\.md$/, ""), parent, extension: name.split(".").pop() });
    parent.children.push(item);
    items.set(path, item);
    return item;
  };
  for (const path of paths) add(path.replace(/\/$/, ""), path.endsWith("/"));
  return { root, get: path => items.get(path) };
}

function explorerProto(calls) {
  const record = name => function (...args) {
    calls.push([name, ...args]);
    return name === "getSortedFolderItems" ? args[0].children.map(child => this.fileItems?.[child.path] ?? { file: child }) : `${name}-result`;
  };
  return {
    getSortedFolderItems: record("getSortedFolderItems"),
    onFileOpen: record("onFileOpen"),
    revealActiveFile: record("revealActiveFile"),
    revealInFolder: record("revealInFolder"),
    afterCreate: record("afterCreate"),
    startRenameFile: record("startRenameFile"),
    saveRename: record("saveRename"),
    createAbstractFile: record("createAbstractFile"),
  };
}

function fakePlugin(overrides = {}) {
  const disposers = [];
  const reports = [];
  const plugin = {
    settings: { newestFirst: false, hiddenExtensions: [], switcher: "", layout: "panes" },
    reveals: new Set(),
    rows: new Map(),
    sortVersion: 0,
    splitActive: true,
    created: new WeakMap(),
    register: disposer => disposers.push(disposer),
    report: (...args) => reports.push(args),
    viewSection: () => "human",
    scopeFolder: () => null,
    mayList: () => true,
    listed: () => true,
    hidesExtension: () => false,
    newestFirst: items => items,
    modeOf: () => ({}),
    markKind: () => {},
    containerOf: () => null,
    paintRow: () => {},
    explorerViews: () => [],
    isSpecialListOpen: () => false,
    isPanes: () => true,
    paneOf: () => "upper",
    mayChange: () => null,
    createRefusal: () => null,
    allowedParent: folder => folder,
    whenReady: () => undefined,
    activePane: () => null,
    ...overrides,
  };
  return { plugin, disposers, reports };
}

function explorerView(proto, v, sortOrder = "alphabetical") {
  const view = Object.create(proto);
  view.sortOrder = sortOrder;
  view.tree = { filter: null };
  view.fileItems = {};
  for (const path of ["Alpha", "Alpha/a.md", "Alpha/b.md", "Beta", "Beta/c.md"]) view.fileItems[path] = { file: v.get(path), el: null };
  return view;
}

describe("split-explorer hooks into Obsidian", () => {
  it("wrapMethod leaves a frozen, read-only, accessor or unextendable method alone and gives an uninstaller that changes nothing", () => {
    const { wrapMethod } = loadHooks();
    const original = () => "original";
    const frozen = Object.freeze({ run: original });
    const readOnly = Object.defineProperty({}, "run", { value: original, writable: false, configurable: true });
    const accessor = Object.defineProperty({}, "run", { get: () => original, set: () => {}, configurable: true });
    const sealed = Object.preventExtensions(Object.create({ run: original }));
    let factories = 0;
    for (const object of [frozen, readOnly, accessor, sealed]) {
      const uninstall = wrapMethod(object, "run", () => { factories++; return () => "wrapped"; });
      assert.equal(object.run(), "original");
      uninstall();
      assert.equal(object.run(), "original");
    }
    assert.equal(factories, 0);
    const plain = { run: original };
    const uninstall = wrapMethod(plain, "run", () => () => "wrapped");
    assert.equal(plain.run(), "wrapped");
    uninstall();
    assert.equal(plain.run, original);
  });

  it("every method that the explorer hooks patch is Obsidian's own again after the plugin's disposers run", async () => {
    const hooks = loadHooks();
    const calls = [];
    const proto = explorerProto(calls);
    const originals = { ...proto };
    const manager = { getNewFileParent: () => "parent", createNewFile: async () => "file", createNewFolder: async () => "folder" };
    const managerOriginals = { ...manager };
    const reveal = { revealInFolder: () => "reveal" };
    const revealOriginal = reveal.revealInFolder;
    const plugins = { enablePlugin: async () => "enabled" };
    const enableOriginal = plugins.enablePlugin;
    const adapter = Object.assign(new FileSystemAdapter(), {
      reconcileDeletion: () => "deleted", reconcileFileInternal: () => {}, reconcileInternalFile: () => {}, queue: fn => fn(),
      getRealPath: path => path, getFullPath: path => path, fsPromises: { readdir: async () => [] },
    });
    const deletionOriginal = adapter.reconcileDeletion;
    const iconicManager = { refreshIcons: () => "icons", refreshChildIcons: () => {} };
    const iconicOriginal = iconicManager.refreshIcons;
    const { plugin, disposers } = fakePlugin({
      app: {
        fileManager: manager,
        internalPlugins: { plugins: { "file-explorer": { instance: reveal } } },
        plugins: { ...plugins, getPlugin: id => (id === "iconic" ? { fileIconManager: iconicManager, getFileItems: () => [] } : null) },
      },
    });
    plugin.app.plugins.enablePlugin = enableOriginal;
    assert.equal(hooks.patchExplorerPrototype(plugin, proto), true);
    hooks.watchFileManagerCreation(plugin, NO_GUARD);
    disposers.push(hooks.patchCoreRevealCommand(plugin));
    disposers.push(hooks.watchPluginEnable(plugin.app, () => {}));
    disposers.push(hooks.installHiddenAdapter(adapter, () => false));
    const iconic = {};
    hooks.attachIconicPlugin(plugin.app, iconic, () => {});
    disposers.push(() => iconic.unwrap?.());
    for (const name of Object.keys(originals)) assert.notEqual(proto[name], originals[name], name);
    for (const name of Object.keys(managerOriginals)) assert.notEqual(manager[name], managerOriginals[name], name);
    assert.notEqual(reveal.revealInFolder, revealOriginal);
    assert.notEqual(plugin.app.plugins.enablePlugin, enableOriginal);
    assert.notEqual(adapter.reconcileDeletion, deletionOriginal);
    assert.notEqual(iconicManager.refreshIcons, iconicOriginal);
    for (const dispose of disposers) dispose();
    for (const name of Object.keys(originals)) assert.equal(proto[name], originals[name], name);
    for (const name of Object.keys(managerOriginals)) assert.equal(manager[name], managerOriginals[name], name);
    assert.equal(reveal.revealInFolder, revealOriginal);
    assert.equal(plugin.app.plugins.enablePlugin, enableOriginal);
    assert.equal(adapter.reconcileDeletion, deletionOriginal);
    assert.equal(iconicManager.refreshIcons, iconicOriginal);
  });

  it("patchExplorerPrototype reports which explorer methods a changed host lacks and patches nothing", () => {
    const hooks = loadHooks();
    const calls = [];
    const proto = explorerProto(calls);
    delete proto.revealActiveFile;
    const before = { ...proto };
    const { plugin, disposers, reports } = fakePlugin();
    assert.equal(hooks.patchExplorerPrototype(plugin, proto), false);
    assert.equal(disposers.length, 0);
    assert.deepEqual({ ...proto }, before);
    assert.equal(reports.length, 1);
    assert.match(reports[0][3].error.message, /revealActiveFile/);
  });

  it("a listing that our code fails on falls back to Obsidian's own listing and reports the failure once", () => {
    const hooks = loadHooks();
    const v = vault(["Alpha/a.md", "Alpha/b.md", "Beta/c.md"]);
    const calls = [];
    const proto = explorerProto(calls);
    const { plugin, reports } = fakePlugin({ listed: () => { throw new Error("listed broke"); }, classifier: new Classifier({ readProperty: () => null, isDisplayable: () => true }) });
    hooks.patchExplorerPrototype(plugin, proto);
    const view = explorerView(proto, v);
    for (let round = 0; round < 3; round++) {
      assert.deepEqual(view.getSortedFolderItems(v.get("Alpha")).map(item => item.file.path), ["Alpha/a.md", "Alpha/b.md"]);
    }
    assert.equal(reports.length, 1);
    assert.equal(reports[0][1], "hook.failed");
    assert.equal(reports[0][3].hook, "getSortedFolderItems");
  });

  it("a host listing that is not an array passes through untouched", () => {
    const hooks = loadHooks();
    const v = vault(["Alpha/a.md"]);
    const strange = { length: 0 };
    const proto = { ...explorerProto([]), getSortedFolderItems: () => strange };
    const { plugin, reports } = fakePlugin({ classifier: new Classifier({ readProperty: () => null, isDisplayable: () => true }) });
    hooks.patchExplorerPrototype(plugin, proto);
    const view = explorerView(proto, v);
    assert.equal(view.getSortedFolderItems(v.get("Alpha")), strange);
    plugin.viewSection = () => null;
    assert.equal(view.getSortedFolderItems(v.get("Alpha")), strange);
    assert.equal(reports.length, 0);
  });

  it("a vault event lists again only the folders it touched, and a modify lists nothing again while the explorer sorts by name", () => {
    const hooks = loadHooks();
    const v = vault(["Alpha/a.md", "Alpha/b.md", "Beta/c.md"]);
    const calls = [];
    const proto = explorerProto(calls);
    const classifier = new Classifier({ readProperty: () => null, isDisplayable: () => true });
    classifier.setRules([]);
    const { plugin } = fakePlugin({ classifier });
    hooks.patchExplorerPrototype(plugin, proto);
    const view = explorerView(proto, v);
    const sorts = () => calls.filter(([name]) => name === "getSortedFolderItems").map(([, folder]) => folder.path);
    const listBoth = () => {
      view.getSortedFolderItems(v.get("Alpha"));
      view.getSortedFolderItems(v.get("Beta"));
    };
    listBoth();
    assert.deepEqual(sorts(), ["Alpha", "Beta"]);
    calls.length = 0;
    classifier.forget(v.get("Alpha/a.md"), [v.get("Alpha")]);
    listBoth();
    assert.deepEqual(sorts(), ["Alpha"]);
    calls.length = 0;
    plugin.sortVersion += 1;
    listBoth();
    assert.deepEqual(sorts(), []);
    view.sortOrder = "byModifiedTime";
    listBoth();
    calls.length = 0;
    plugin.sortVersion += 1;
    listBoth();
    assert.deepEqual(sorts(), ["Alpha", "Beta"]);
  });

  it("the explorer hooks keep Obsidian's behaviour when the plugin's decision fails", async () => {
    const hooks = loadHooks();
    const v = vault(["Alpha/a.md"]);
    const calls = [];
    const proto = explorerProto(calls);
    const fail = () => { throw new Error("broken"); };
    const { plugin, reports } = fakePlugin({ listed: fail, isSpecialListOpen: fail, explorerViews: fail, viewSection: () => "human" });
    hooks.patchExplorerPrototype(plugin, proto);
    const view = explorerView(proto, v);
    const file = v.get("Alpha/a.md");
    plugin.created.set(file, {});
    view.activeDom = { file };
    assert.equal(view.onFileOpen(file), "onFileOpen-result");
    assert.equal(view.revealActiveFile(), "revealActiveFile-result");
    assert.equal(view.revealInFolder(file), "revealInFolder-result");
    assert.equal(view.afterCreate(file, false), "afterCreate-result");
    assert.equal(view.startRenameFile(file), "startRenameFile-result");
    assert.deepEqual(calls.map(([name, arg]) => [name, arg]), [
      ["onFileOpen", file], ["revealActiveFile", undefined], ["revealInFolder", file], ["afterCreate", file], ["startRenameFile", file],
    ]);
    assert.deepEqual([...new Set(reports.map(report => report[3].hook))].sort(), ["afterCreate", "onFileOpen", "revealActiveFile", "revealInFolder", "startRenameFile"]);
  });

  it("a refusal check that fails still refuses the rename, so a broken check never lets a protected rename through", () => {
    const hooks = loadHooks();
    const v = vault(["Alpha/a.md"]);
    const calls = [];
    const proto = explorerProto(calls);
    const { plugin } = fakePlugin({ mayChange: () => { throw new Error("policy broke"); } });
    hooks.patchExplorerPrototype(plugin, proto);
    const view = explorerView(proto, v);
    assert.throws(() => view.startRenameFile(v.get("Alpha/a.md")), /policy broke/);
    assert.equal(calls.length, 0);
  });

  it("the file manager, reveal command, search, Iconic and plugin-enable hooks return the host's result when the plugin's part fails", async () => {
    const hooks = loadHooks();
    const fail = () => { throw new Error("broken"); };
    const created = Object.assign(new TFile(), { path: "New.md" });
    const manager = { getNewFileParent: () => "host-parent", createNewFile: async () => created };
    const reveal = { revealInFolder: () => "host-reveal" };
    const iconicManager = { refreshIcons: () => "icons", refreshChildIcons: () => {} };
    const plugins = { enablePlugin: async () => "enabled", getPlugin: id => (id === "iconic" ? { fileIconManager: iconicManager, getFileItems: () => [] } : null) };
    const { plugin, reports } = fakePlugin({
      activePane: fail, claimCreated: fail, isUnified: () => false, classifier: { revealSection: fail },
      app: { fileManager: manager, internalPlugins: { plugins: { "file-explorer": { instance: reveal } } }, plugins },
    });
    hooks.watchFileManagerCreation(plugin, NO_GUARD);
    assert.equal(manager.getNewFileParent(), "host-parent");
    assert.equal(await manager.createNewFile(null, "New", "md"), created);
    hooks.patchCoreRevealCommand(plugin);
    assert.equal(await reveal.revealInFolder(created), "host-reveal");
    const tree = { filter: null, setSearchFilter(value) { this.filter = value; return "filtered"; } };
    hooks.watchTreeSearch({ tree }, new WeakSet(), fail);
    assert.equal(tree.setSearchFilter("x"), "filtered");
    hooks.attachIconicPlugin(plugin.app, {}, fail);
    assert.equal(iconicManager.refreshIcons(), "icons");
    hooks.watchPluginEnable(plugin.app, fail);
    assert.equal(await plugins.enablePlugin("other"), "enabled");
    assert.deepEqual([...new Set(reports.map(report => report[3].hook))].sort(), ["createNewFile", "getNewFileParent", "revealInFolder"]);
  });

  it("the hidden-item adapter hook lets Obsidian delete a hidden path when the plugin cannot decide whether to show it", async () => {
    const deleted = [];
    const original = function (realPath, path) { deleted.push(path); return "deleted"; };
    const wrapped = revealHidden(original, () => { throw new Error("broken"); });
    const adapter = { reconcileFileInternal: async () => { throw new Error("must not index"); } };
    assert.equal(await wrapped.call(adapter, "/real/.private", ".private"), "deleted");
    assert.deepEqual(deleted, [".private"]);
  });
});
