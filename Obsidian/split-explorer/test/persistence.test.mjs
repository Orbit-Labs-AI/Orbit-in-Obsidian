import assert from "node:assert/strict";
import test from "node:test";
import { loadPlugin, vault } from "./load-plugin.mjs";

const { SplitExplorerPlugin, SplitExplorerSettingTab, Classifier, sanitizeSettings, propertyValue, planSnapshot, planRevert } = loadPlugin([
  "SplitExplorerPlugin", "SplitExplorerSettingTab", "Classifier", "sanitizeSettings", "propertyValue", "planSnapshot", "planRevert",
]);

function fixture({ paths = ["a.md", "X/"], frontmatter = {}, rules = [], history = true, device = "aaaaaa" } = {}) {
  const tree = vault(paths);
  const files = new Map();
  const folders = new Set();
  const notes = new Map(Object.entries(structuredClone(frontmatter)));
  const plugin = new SplitExplorerPlugin();
  plugin.suite.configReady = true;
  const adapter = {
    exists: async (path) => files.has(path) || folders.has(path),
    stat: async (path) => files.has(path) ? { type: "file" } : null,
    read: async (path) => {
      if (!files.has(path)) throw Object.assign(new Error("Not found"), { code: "ENOENT" });
      return files.get(path);
    },
    write: async (path, text) => { files.set(path, text); },
    process: async (path, change) => adapter.write(path, change(await adapter.read(path))),
    mkdir: async (path) => { folders.add(path); },
    append: async (path, text) => adapter.write(path, (files.get(path) ?? "") + text),
    list: async (path) => ({ files: [...files.keys()].filter((name) => name.startsWith(`${path}/`)), folders: [] }),
  };
  const loaded = () => {
    const items = [];
    const visit = (item) => { items.push(item); item.children?.forEach(visit); };
    visit(tree.root);
    return items;
  };
  Object.assign(plugin, {
    app: {
      vault: {
        adapter, configDir: ".obsidian", getAllLoadedFiles: loaded,
        getAbstractFileByPath: tree.get,
        getMarkdownFiles: () => loaded().filter((file) => file.extension === "md"),
      },
      metadataCache: { getFileCache: (file) => ({ frontmatter: notes.get(file.path) ?? {} }) },
      fileManager: {
        processFrontMatter: async (file, callback) => {
          const fm = structuredClone(notes.get(file.path) ?? {});
          callback(fm);
          notes.set(file.path, fm);
        },
      },
    },
    settings: sanitizeSettings({ rules, history }),
    savedSettings: sanitizeSettings({ rules, history }),
    settingsWrite: Promise.resolve(true), vaultText: null, persistedVaultText: null,
    vaultWrite: Promise.resolve(true), writes: new Map(),
    historyWrite: Promise.resolve(true), historyCache: null, historyExists: false,
    historyViews: new Set(), deviceId: device, sequence: 0, gitNotices: 0,
    watchWindow() {}, redrawSettings() {},
    notifyGit() { this.gitNotices++; },
    historyChanged() { this.historyCache = null; },
    manifest: { dir: ".obsidian/plugins/orbit-split-explorer" },
    saveData: async (settings) => { files.set(`${plugin.manifest.dir}/data.json`, JSON.stringify(settings)); },
    refresh() { this.classifier.invalidate(); },
    relist() { this.classifier.invalidate(); },
    setPending(file, section, expect, value) { this.classifier.pending.set(file, { section, expect, value }); this.classifier.invalidate(); },
    clearPending(file) { this.classifier.pending.delete(file); },
  });
  plugin.classifier = new Classifier({
    readProperty: (file) => propertyValue(notes.get(file.path), plugin.settings.property),
    isDisplayable: () => true,
  });
  plugin.classifier.setRules(plugin.allRules());
  return { plugin, tree, notes, files, folders, adapter };
}

async function mutedErrors(run) {
  const original = console.error;
  console.error = () => {};
  try { return await run(); } finally { console.error = original; }
}

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

test("a saved move persists rules and history, and undo survives a plugin restart", async () => {
  const first = fixture();
  await first.plugin.moveItems([first.tree.get("X")], "agent");
  assert.match(first.files.get(".split-explorer"), /\/X/);
  const records = await first.plugin.loadHistory();
  assert.deepEqual(records.map((entry) => entry.type), ["move", "snapshot"]);
  assert.equal(first.plugin.classifier.sectionOf(first.tree.get("X")), "agent");
  assert.ok(first.plugin.gitNotices >= 2);

  const restarted = fixture();
  for (const [path, text] of first.files) restarted.files.set(path, text);
  restarted.folders.add(".split-explorer-history");
  await restarted.plugin.loadVaultRules();
  await restarted.plugin.undo((await restarted.plugin.loadHistory())[0]);
  assert.equal(restarted.plugin.classifier.sectionOf(restarted.tree.get("X")), "human");
  assert.equal((await restarted.plugin.loadHistory())[0].type, "undo");
});

test("syncing two device journals preserves both histories and supports remote undo", async () => {
  const a = fixture();
  const b = fixture({ device: "bbbbbb" });
  await a.plugin.moveItems([a.tree.get("X")], "agent");
  await b.plugin.saveSnapshot("Device B");
  for (const [path, text] of a.files) if (path.startsWith(".split-explorer")) b.files.set(path, text);
  b.folders.add(".split-explorer-history");
  b.plugin.historyCache = null;
  await b.plugin.loadVaultRules();
  const all = await b.plugin.loadHistory();
  assert.equal(all.length, 3);
  assert.deepEqual(new Set(all.map((entry) => entry.device)), new Set(["aaaaaa", "bbbbbb"]));
  await b.plugin.undo(all.find((entry) => entry.type === "move"));
  assert.equal(b.plugin.classifier.sectionOf(b.tree.get("X")), "human");
  assert.equal([...b.files.keys()].filter((path) => path.endsWith(".jsonl")).length, 2);
});

test("a failed shared-rules write retains device rules, including with history off", async () => {
  const { plugin, files, adapter } = fixture({ rules: ["/X"], history: false });
  await plugin.persistSettings();
  adapter.write = async () => { throw new Error("read-only rules"); };
  const result = await mutedErrors(() => plugin.shareDeviceRules());
  assert.equal(result, false);
  assert.deepEqual(plugin.settings.rules, ["/X"]);
  assert.deepEqual(JSON.parse(files.get(`${plugin.manifest.dir}/data.json`)).rules, ["/X"]);
  assert.equal(plugin.vaultText, null);
  assert.equal(plugin.gitNotices, 0);
});

test("a failed folder move does not discard its old device override or invent history", async () => {
  const { plugin, tree, files, adapter } = fixture({ rules: ["!/X"] });
  await plugin.persistSettings();
  adapter.write = async () => { throw new Error("disk full"); };
  await mutedErrors(() => plugin.moveItems([tree.get("X")], "agent"));
  assert.deepEqual(plugin.settings.rules, ["!/X"]);
  assert.deepEqual(JSON.parse(files.get(`${plugin.manifest.dir}/data.json`)).rules, ["!/X"]);
  assert.equal(plugin.classifier.sectionOf(tree.get("X")), "human");
  assert.deepEqual(await plugin.loadHistory(), []);
});

test("queued settings cannot persist a failed move's rule removal, and can be retried", async () => {
  const { plugin, tree, files, adapter } = fixture({ rules: ["!/X"] });
  await plugin.persistSettings();
  const gate = deferred();
  adapter.write = async () => { await gate.promise; throw new Error("disk full"); };
  await mutedErrors(async () => {
    const move = plugin.moveItems([tree.get("X")], "agent");
    const settings = plugin.updateSettings({ labels: false });
    gate.resolve();
    await move;
    assert.equal(await settings, false, "a queued snapshot depending on the failed move must also fail");
  });
  assert.deepEqual(plugin.settings.rules, ["!/X"]);
  assert.deepEqual(JSON.parse(files.get(`${plugin.manifest.dir}/data.json`)).rules, ["!/X"]);
  assert.equal(plugin.settings.labels, true);
  assert.equal(plugin.classifier.sectionOf(tree.get("X")), "human");
  assert.deepEqual(await plugin.loadHistory(), []);
  assert.equal(await plugin.updateSettings({ labels: false }), true, "fresh saves work after the failed queue drains");
  assert.deepEqual(JSON.parse(files.get(`${plugin.manifest.dir}/data.json`)).rules, ["!/X"]);
  assert.equal(JSON.parse(files.get(`${plugin.manifest.dir}/data.json`)).labels, false);
});

test("overlapping note and folder moves own separate deltas and share the true initial snapshot", async () => {
  const { plugin, tree } = fixture();
  const gate = deferred();
  const process = plugin.app.fileManager.processFrontMatter;
  plugin.app.fileManager.processFrontMatter = async (...args) => { await gate.promise; return process(...args); };
  const noteMove = plugin.moveItems([tree.get("a.md")], "agent");
  await plugin.moveItems([tree.get("X")], "agent");
  gate.resolve();
  await noteMove;
  const all = await plugin.loadHistory();
  const note = all.find((entry) => entry.items?.[0]?.path === "a.md");
  const folder = all.find((entry) => entry.items?.[0]?.path === "X");
  assert.deepEqual(note.changes.map((change) => change.kind), ["property"]);
  assert.deepEqual(folder.changes.map((change) => change.kind), ["vault"]);
  const baseline = all.filter((entry) => entry.auto === "first");
  assert.equal(baseline.length, 1);
  assert.equal(Object.hasOwn(baseline[0].state.properties, "a.md"), false, "notes without the property are left out");
  assert.equal(baseline[0].state.vault, null);
  await plugin.undo(note);
  assert.equal(plugin.classifier.sectionOf(tree.get("X")), "agent");
  assert.equal(plugin.currentProperty(tree.get("a.md")), null);
});

test("the first explicit rules save captures a baseline; stale drafts and disk pulls are rejected", async () => {
  const { plugin, files } = fixture();
  assert.equal(plugin.rulesOf("vault"), null);
  assert.equal(await plugin.saveRulesEdit("vault", "/X", null), true);
  assert.equal(plugin.rulesOf("vault"), "/X\n");
  const all = await plugin.loadHistory();
  assert.deepEqual(all.map((entry) => entry.type), ["rules", "snapshot"]);
  assert.equal(all[1].state.vault, null);
  assert.equal(await plugin.saveRulesEdit("vault", "/Old", null), false);
  files.set(".split-explorer", "/Pulled\n");
  assert.equal(await mutedErrors(() => plugin.saveRulesEdit("vault", "/Draft", "/X\n")), false);
  assert.equal(files.get(".split-explorer"), "/Pulled\n");
  assert.equal((await plugin.loadHistory()).length, 2);
});

test("rulesOf returns vault text or cloned device rules and pairs with saveRulesEdit", async () => {
  const { plugin } = fixture();
  const prev = plugin.rulesOf("device");
  assert.deepEqual(prev, plugin.settings.rules);
  assert.notEqual(prev, plugin.settings.rules);
  assert.equal(await plugin.saveRulesEdit("device", [...prev, "/Y"].join("\n"), prev), true);
  assert.ok(plugin.rulesOf("device").includes("/Y"));
  assert.equal(await plugin.saveRulesEdit("device", "/Z", prev), false);
});

test("a snapshot records only the notes that have the property, and a restore leaves the others alone", () => {
  const { plugin } = fixture({ paths: ["a.md", "b.md"], frontmatter: { "b.md": { workspace: "agent" } } });
  const captured = plugin.captureState();
  assert.equal(Object.hasOwn(captured.properties, "a.md"), false);
  assert.deepEqual(captured.properties["b.md"], { key: "workspace", value: "agent" });
  assert.equal(captured.property, "workspace");
  const later = fixture({ paths: ["a.md", "b.md", ".claude/task.md"], frontmatter: {
    "a.md": { workspace: "agent" }, "b.md": { workspace: "human" }, ".claude/task.md": { workspace: "agent" },
  } });
  const snapshot = { v: 1, id: "saved", time: "2026-10-18T10:00:00.000Z", device: "aaaaaa", type: "snapshot", state: captured };
  const plan = planSnapshot(snapshot, [], later.plugin.currentState(), { device: "aaaaaa" });
  assert.deepEqual(plan.changes.map((change) => change.path), ["b.md"]);
});

test("snapshots omit notes with unavailable metadata instead of recording property absence", async () => {
  const { plugin, notes } = fixture({ paths: ["a.md", "b.md"], frontmatter: { "a.md": { workspace: "agent" } } });
  const cached = plugin.app.metadataCache.getFileCache;
  plugin.app.metadataCache.getFileCache = (file) => file.path === "a.md" ? null : cached(file);
  assert.equal(await plugin.saveSnapshot("Metadata still loading"), true);
  const snapshot = (await plugin.loadHistory())[0];
  assert.equal(Object.hasOwn(snapshot.state.properties, "a.md"), false);
  assert.equal(Object.hasOwn(snapshot.state.properties, "b.md"), false);
  plugin.app.metadataCache.getFileCache = cached;
  const plan = planSnapshot(snapshot, [], plugin.currentState(), { device: "aaaaaa" });
  assert.deepEqual(plan.changes, []);
  assert.equal(notes.get("a.md").workspace, "agent");
});

test("hidden-list drafts refuse to overwrite a newer visibility selection", async () => {
  const { plugin } = fixture();
  plugin.settings.hidden = ["/.private"];
  await plugin.persistSettings();
  const tab = new SplitExplorerSettingTab({}, plugin);
  tab.display = () => {};
  let onChange;
  const buttons = [];
  const setting = {
    descEl: { createDiv() {} },
    addTextArea(build) {
      build({ setValue() { return this; }, onChange(callback) { onChange = callback; return this; }, inputEl: {} });
    },
    addButton(build) {
      build({ setButtonText() { return this; }, setCta() { return this; },
        setDisabled() { return this; }, onClick(callback) { buttons.push(callback); return this; } });
    },
  };
  tab.draftArea(setting, "hidden", plugin.settings.hidden, 4);
  onChange("/.private\n/.github");
  assert.equal(await plugin.updateSettings({ hidden: [] }), true);
  await buttons[0]();
  assert.deepEqual(plugin.settings.hidden, []);
  assert.equal(tab.drafts.hidden.value, "/.private\n/.github", "the refused draft remains available");
  await buttons[1]();
  buttons.length = 0;
  tab.draftArea(setting, "hidden", plugin.settings.hidden, 4);
  onChange("/.github");
  await buttons[0]();
  assert.deepEqual(plugin.settings.hidden, ["/.github"]);
  assert.equal(tab.drafts.hidden, undefined);
});

test("a stale restore preview applies nothing, even if the rules arrived directly on disk", async () => {
  const { plugin, files } = fixture();
  const plan = { changes: [{ kind: "vault", before: null, after: "/X\n" }], skipped: [] };
  files.set(".split-explorer", "/Pulled\n");
  assert.equal(await plugin.applyPlan(plan, { type: "restore" }), false);
  assert.equal(files.get(".split-explorer"), "/Pulled\n");
  assert.deepEqual(await plugin.loadHistory(), []);
});

test("property writes record the real pre-write value and reject intervening edits during undo", async () => {
  const { plugin, tree, notes } = fixture();
  const change = plugin.beginChange();
  notes.set("a.md", { Workspace: ["human"], title: "Keep" });
  await plugin.writeProperty(tree.get("a.md"), { key: "workspace", value: "agent" }, { change });
  assert.deepEqual(change.properties[0].before, { key: "Workspace", value: ["human"] });
  assert.deepEqual(notes.get("a.md"), { title: "Keep", workspace: "agent" });
  notes.set("a.md", { workspace: "backlog", title: "Keep" });
  const undo = plugin.beginChange();
  await mutedErrors(() => plugin.writeProperty(tree.get("a.md"), null, {
    change: undo, expected: { key: "workspace", value: "agent" },
  }));
  assert.equal(undo.failed, true);
  assert.deepEqual(undo.properties, []);
  assert.equal(notes.get("a.md").workspace, "backlog");
});

test("renames after property removal are recorded and literal hidden selections follow parents", async () => {
  const { plugin, tree } = fixture({ paths: ["a.md", "Projects/App/"], frontmatter: { "a.md": { workspace: "agent" } } });
  await plugin.moveItems([tree.get("a.md")], "human");
  const move = (await plugin.loadHistory()).find((entry) => entry.type === "move");
  const file = tree.get("a.md");
  file.path = "b.md";
  plugin.onRename(file, "a.md");
  await plugin.historyWrite;
  const all = await plugin.loadHistory();
  assert.equal(all[0].type, "rename");
  assert.equal(all[0].from, "a.md");
  const plan = planRevert(all, new Set([move.id]), { vault: null, device: [], property: (path) => path === "b.md" ? null : undefined });
  assert.equal(plan.changes[0].path, "b.md");
  plugin.settings.hidden = ["/Projects/App/.claude", "!/Projects/App/.claude/.cache"];
  let synced = 0;
  plugin.syncHidden = () => { synced++; };
  const folder = tree.get("Projects/App");
  folder.path = "Projects/New";
  plugin.onRename(folder, "Projects/App");
  await plugin.settingsWrite;
  assert.deepEqual(plugin.settings.hidden, ["/Projects/New/.claude", "!/Projects/New/.claude/.cache"]);
  assert.equal(synced, 1);
});

test("a failed journal append is not reported as a saved snapshot or cached history", async () => {
  const { plugin, adapter } = fixture();
  adapter.append = async () => { throw new Error("disk full"); };
  assert.equal(await mutedErrors(() => plugin.saveSnapshot("Not saved")), false);
  assert.deepEqual(await plugin.loadHistory(), []);
  assert.equal(plugin.gitNotices, 0);
  assert.equal(plugin.historyExists, false);
});

test("Git attributes updates are idempotent and preserve existing lines", async () => {
  const { plugin, files } = fixture();
  files.set(".gitattributes", "*.md text eol=lf\r\n");
  await plugin.addUnionLine();
  await plugin.addUnionLine();
  const text = files.get(".gitattributes");
  assert.match(text, /^\*\.md text eol=lf\r\n/);
  assert.equal(text.split(".split-explorer merge=union").length - 1, 1);
  assert.equal(plugin.gitNotices, 1);
});

test("a new history entry starts a fresh line after an interrupted append", async () => {
  const { plugin, files } = fixture();
  await plugin.saveSnapshot("First");
  const path = [...files.keys()].find((name) => name.endsWith(".jsonl"));
  files.set(path, files.get(path) + '{"v":1,"id":"interrupted');
  plugin.historyChanged();
  assert.equal(await plugin.saveSnapshot("Second"), true);
  assert.deepEqual((await plugin.loadHistory()).map((entry) => entry.name), ["Second", "First"]);
  assert.equal(plugin.historyReadFailed, false);
  assert.equal(plugin.historyCache?.length, 2);
});

test("unreadable history is not cached as complete or used for an undo", async () => {
  const { plugin, tree, adapter } = fixture();
  await plugin.moveItems([tree.get("X")], "agent");
  const move = (await plugin.loadHistory())[0];
  plugin.historyCache = null;
  const read = adapter.read;
  adapter.read = async (path) => {
    if (path.endsWith(".jsonl")) throw new Error("unreadable journal");
    return read(path);
  };
  await mutedErrors(() => plugin.undo(move));
  assert.equal(plugin.historyReadFailed, true);
  assert.equal(plugin.historyCache, null);
  assert.equal(plugin.classifier.sectionOf(tree.get("X")), "agent");
  adapter.read = read;
  assert.equal((await plugin.loadHistory()).length, 2);
  assert.equal(plugin.historyReadFailed, false);
});

test("undo and restore require recording so their own changes remain reversible", async () => {
  const { plugin, tree } = fixture();
  await plugin.moveItems([tree.get("X")], "agent");
  const all = await plugin.loadHistory();
  plugin.settings.history = false;
  await plugin.undo(all[0]);
  await plugin.restore(all[1]);
  assert.equal(plugin.classifier.sectionOf(tree.get("X")), "agent");
  assert.equal((await plugin.loadHistory()).length, 2);
});

test("Git notification only calls the existing edit timer and status refresh", () => {
  const { plugin } = fixture();
  const previousWindow = globalThis.window;
  const otherWindow = {};
  const main = { activeWindow: otherWindow };
  const calls = [];
  globalThis.window = main;
  const timer = () => { assert.equal(main.activeWindow, main); calls.push("timer"); };
  timer.cancel = () => calls.push("cancel");
  const git = { autoCommitDebouncer: timer, commit: () => assert.fail("must not commit"), push: () => assert.fail("must not push") };
  plugin.app.plugins = { getPlugin: (id) => (id === "obsidian-git" ? git : null) };
  plugin.app.workspace = { trigger: (event) => calls.push(event) };
  try {
    plugin.nudgeGit();
    assert.deepEqual(calls, ["cancel", "timer", "obsidian-git:refresh"]);
    assert.equal(main.activeWindow, otherWindow);
    delete git.autoCommitDebouncer;
    calls.length = 0;
    plugin.nudgeGit();
    assert.deepEqual(calls, ["obsidian-git:refresh"]);
    plugin.app.plugins.getPlugin = () => null;
    calls.length = 0;
    plugin.nudgeGit();
    assert.deepEqual(calls, []);
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});
