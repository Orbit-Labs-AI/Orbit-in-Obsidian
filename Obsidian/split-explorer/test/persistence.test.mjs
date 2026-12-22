import assert from "node:assert/strict";
import test from "node:test";
import { createDevice, DATA_FILE } from "./vault-device.mjs";

const RULES = ".split-explorer";
const SAVING_RULES = { path: /^\.split-explorer\..*\.tmp$/ };
const JOURNAL = { path: /\.jsonl$/ };

async function device(t, { paths = ["a.md", "X/"], files = {}, settings = {}, ...options } = {}) {
  const git = { nudges: 0, autoCommitDebouncer: () => { git.nudges += 1; } };
  const d = await createDevice({
    files: { ...Object.fromEntries(paths.map(path => [path, ""])), ...files }, settings, plugins: { "obsidian-git": git }, ...options,
  });
  t.after(() => d.dispose());
  const saved = () => JSON.parse(d.text(DATA_FILE));
  const sectionOf = path => d.plugin.api.sectionOf(path);
  const types = async () => (await d.history()).map(entry => entry.type);
  const quietly = run => { t.mock.method(console, "error", () => {}); return d.on(run()); };
  return { d, git, saved, sectionOf, types, quietly };
}

const page = properties => "---\n" + properties + "\n---\ntext";

for (const platform of ["darwin", "win32"]) {
  test("a saved move persists rules and history, and undo survives a plugin restart on " + platform, async t => {
    const { d, git, sectionOf, types } = await device(t, { platform });
    await d.on(d.plugin.moveItems(d.items("X"), "agent"));
    assert.match(d.text(RULES), /\/X\n/);
    assert.deepEqual(await types(), ["move", "snapshot"]);
    assert.equal(sectionOf("X"), "agent");
    assert.ok(git.nudges >= 1);
    await d.restart();
    assert.equal(sectionOf("X"), "agent");
    await d.on(d.plugin.undo((await d.history())[0]));
    assert.equal(sectionOf("X"), "human");
    assert.equal((await types())[0], "undo");
  });

  test("syncing two device journals preserves both histories and supports remote undo on " + platform, async t => {
    const { d: a } = await device(t);
    const { d: b, sectionOf } = await device(t, { platform, deviceId: "bbbbbbbb" });
    await a.on(a.plugin.moveItems(a.items("X"), "agent"));
    await b.on(b.plugin.saveSnapshot("Device B"));
    await a.settle();
    await b.pull(Object.fromEntries(a.shared().filter(path => path.startsWith(RULES)).map(path => [path, a.text(path)])));
    assert.equal(sectionOf("X"), "agent");
    const all = await b.history();
    assert.equal(all.length, 3);
    assert.deepEqual(new Set(all.map(entry => entry.device)), new Set(["aaaaaaaa", "bbbbbbbb"]));
    await b.on(b.plugin.undo(all.find(entry => entry.type === "move")));
    assert.equal(sectionOf("X"), "human");
    assert.equal(b.paths().filter(path => path.endsWith(".jsonl")).length, 2);
  });
}

test("a failed shared-rules write retains device rules, including with history off", async t => {
  const { d, git, saved, quietly } = await device(t, { settings: { rules: ["/X"], history: false } });
  d.faults.fail("writeFile", { ...SAVING_RULES, code: "EROFS" });
  assert.equal(await quietly(() => d.plugin.shareDeviceRules()), false);
  await d.settle();
  d.faults.assertUsed();
  assert.deepEqual(d.plugin.settings.rules, ["/X"]);
  assert.deepEqual(saved().rules, ["/X"]);
  assert.equal(d.plugin.rulesOf("vault"), null);
  assert.equal(d.text(RULES), null);
  assert.equal(git.nudges, 0);
});

test("a failed folder move does not discard its old device override or invent history", async t => {
  const { d, saved, sectionOf, quietly } = await device(t, { settings: { rules: ["!/X"] } });
  d.faults.fail("writeFile", { ...SAVING_RULES, code: "ENOSPC" });
  await quietly(() => d.plugin.moveItems(d.items("X"), "agent"));
  assert.deepEqual(await d.history(), []);
  d.faults.assertUsed();
  assert.deepEqual(d.plugin.settings.rules, ["!/X"]);
  assert.deepEqual(saved().rules, ["!/X"]);
  assert.equal(sectionOf("X"), "human");
});

test("queued settings cannot persist a failed move's rule removal, and can be retried", async t => {
  const { d, saved, sectionOf, quietly } = await device(t, { settings: { rules: ["!/X"] } });
  const hold = d.faults.hold("writeFile", SAVING_RULES);
  d.faults.fail("writeFile", { ...SAVING_RULES, code: "ENOSPC" });
  await quietly(async () => {
    const move = d.plugin.moveItems(d.items("X"), "agent");
    const settings = d.plugin.updateSettings({ labels: false });
    await hold.reached;
    hold.release();
    await move;
    assert.equal(await settings, false, "a queued snapshot depending on the failed move must also fail");
  });
  assert.deepEqual(d.plugin.settings.rules, ["!/X"]);
  assert.deepEqual(saved().rules, ["!/X"]);
  assert.equal(d.plugin.settings.labels, true);
  assert.equal(sectionOf("X"), "human");
  assert.deepEqual(await d.history(), []);
  assert.equal(await d.on(d.plugin.updateSettings({ labels: false })), true, "fresh saves work after the failed queue drains");
  assert.deepEqual([saved().rules, saved().labels], [["!/X"], false]);
});

test("overlapping note and folder moves own separate deltas and share the true initial snapshot", async t => {
  const { d, sectionOf } = await device(t);
  const gate = Promise.withResolvers();
  const fm = d.app.fileManager;
  const write = fm.processFrontMatter.bind(fm);
  fm.processFrontMatter = async (...args) => { await gate.promise; return write(...args); };
  const noteMove = d.plugin.moveItems(d.items("a.md"), "agent");
  await d.on(d.plugin.moveItems(d.items("X"), "agent"));
  gate.resolve();
  await d.on(noteMove);
  const all = await d.history();
  const [note, folder] = ["a.md", "X"].map(path => all.find(entry => entry.items?.[0]?.path === path));
  assert.deepEqual(note.changes.map(change => change.kind), ["property"]);
  assert.deepEqual(folder.changes.map(change => change.kind), ["vault"]);
  const baseline = all.filter(entry => entry.auto === "first");
  assert.equal(baseline.length, 1);
  assert.deepEqual(baseline[0].state.properties, {}, "notes without the property are left out");
  assert.equal(baseline[0].state.vault, null);
  await d.on(d.plugin.undo(note));
  await d.settle();
  assert.equal(sectionOf("X"), "agent");
  assert.equal(d.properties("a.md"), null);
});

test("the first explicit rules save captures a baseline; stale drafts and disk pulls are rejected", async t => {
  const { d, types, quietly } = await device(t);
  const save = (text, before) => quietly(() => d.plugin.saveRulesEdit("vault", text, before));
  assert.equal(d.plugin.rulesOf("vault"), null);
  assert.equal(await save("/X", null), true);
  assert.equal(d.plugin.rulesOf("vault"), "/X\n");
  assert.deepEqual(await types(), ["rules", "snapshot"]);
  assert.equal((await d.history())[1].state.vault, null);
  assert.equal(await save("/Old", null), false);
  d.disk.outside.write(RULES, "/Pulled\n");
  assert.equal(await save("/Draft", "/X\n"), false);
  assert.equal(d.text(RULES), "/Pulled\n");
  assert.equal((await d.history()).length, 2);
});

test("rulesOf returns vault text or cloned device rules and pairs with saveRulesEdit", async t => {
  const { d } = await device(t);
  const save = (text, before) => d.on(d.plugin.saveRulesEdit("device", text, before));
  const before = d.plugin.rulesOf("device");
  assert.deepEqual(before, d.plugin.settings.rules);
  assert.ok(before !== d.plugin.settings.rules);
  assert.equal(await save([...before, "/Y"].join("\n"), before), true);
  assert.ok(d.plugin.rulesOf("device").includes("/Y"));
  assert.equal(await save("/Z", before), false);
});

test("a snapshot records only the notes that have the property, and a restore leaves the others alone", async t => {
  const agent = page("workspace: agent");
  const { d } = await device(t, { paths: ["a.md"], files: { "b.md": agent } });
  await d.on(d.plugin.saveSnapshot("Before"));
  const [snapshot] = await d.history();
  assert.deepEqual(snapshot.state.properties, { "b.md": { key: "workspace", value: "agent" } });
  assert.equal(snapshot.state.property, "workspace");
  for (const [path, text] of Object.entries({ "a.md": agent, "b.md": page("workspace: human"), ".claude/task.md": agent })) d.disk.outside.write(path, text);
  await d.settle();
  await d.on(d.app.vault.adapter.reconcileInternalFile(".claude"));
  await d.settle();
  assert.ok(d.item(".claude/task.md"), "a hidden folder is listed too");
  await d.on(d.plugin.restore(snapshot));
  await d.confirm();
  assert.deepEqual(["a.md", "b.md", ".claude/task.md"].map(path => d.properties(path).workspace), ["agent", "agent", "agent"]);
  assert.deepEqual((await d.history())[0].changes.map(change => change.path), ["b.md"]);
});

test("snapshots omit notes with unavailable metadata instead of recording property absence", async t => {
  const { d } = await device(t, { paths: ["a.md"] });
  await d.on(d.app.vault.create("new.md", page("workspace: agent")));
  assert.equal(d.app.metadataCache.getFileCache(d.item("new.md")), null, "still being indexed");
  assert.equal(await d.on(d.plugin.saveSnapshot("Metadata still loading")), true);
  const [snapshot] = await d.history();
  assert.deepEqual(snapshot.state.properties, {});
  assert.equal(d.plugin.api.sectionOf("new.md"), "agent");
  await d.on(d.plugin.restore(snapshot));
  assert.equal(d.dialog, null, "there is nothing to restore");
  assert.equal(d.properties("new.md").workspace, "agent");
});

test("hidden-list drafts refuse to overwrite a newer visibility selection", async t => {
  const { d } = await device(t, { settings: { language: "en", hidden: ["/.private"] } });
  const { drafts } = d.openSettings();
  const row = () => d.setting("Hidden item patterns");
  const field = () => row().querySelector("textarea");
  d.write(field(), "/.private\n/.github");
  assert.equal(await d.on(d.plugin.updateSettings({ hidden: [] })), true);
  await d.press(row(), "Save");
  assert.deepEqual(d.plugin.settings.hidden, []);
  assert.equal(field().value, "/.private\n/.github", "the refused draft remains available");
  await d.press(row(), "Discard draft");
  assert.equal(field().value, "");
  d.write(field(), "/.github");
  await d.press(row(), "Save");
  assert.deepEqual(d.plugin.settings.hidden, ["/.github"]);
  assert.equal(drafts.hidden, undefined);
});

test("a stale restore preview applies nothing, even if the rules arrived directly on disk", async t => {
  const { d } = await device(t);
  const plan = { changes: [{ kind: "vault", before: null, after: "/X\n" }], skipped: [] };
  d.disk.outside.write(RULES, "/Pulled\n");
  assert.equal(await d.on(d.plugin.applyPlan(plan, { type: "restore" })), false);
  assert.equal(d.text(RULES), "/Pulled\n");
  assert.deepEqual(await d.history(), []);
});

test("property writes record the real pre-write value and reject intervening edits during undo", async t => {
  const { d, quietly } = await device(t, { files: { "a.md": page("Workspace:\n  - human\ntitle: Keep") } });
  const agent = { key: "workspace", value: "agent" };
  const change = d.plugin.beginChange();
  await d.on(d.plugin.writeProperty(d.item("a.md"), agent, { change }));
  assert.deepEqual(change.properties[0].before, { key: "Workspace", value: ["human"] });
  assert.deepEqual(d.properties("a.md"), { title: "Keep", workspace: "agent" });
  d.disk.outside.write("a.md", page("workspace: backlog\ntitle: Keep"));
  const undo = d.plugin.beginChange();
  await quietly(() => d.plugin.writeProperty(d.item("a.md"), null, { change: undo, expected: agent }));
  assert.equal(undo.failed, true);
  assert.deepEqual(undo.properties, []);
  assert.equal(d.properties("a.md").workspace, "backlog");
  assert.deepEqual(d.notices(), [d.source("orbit-core/split-explorer/strings-core.js").getT().stalePlan], "the reason is the outdated plan, not the YAML");
});

test("renames after property removal are recorded and literal hidden selections follow parents", async t => {
  const { d, saved } = await device(t, { paths: ["Projects/App/n.md"], files: { "a.md": page("workspace: agent") }, settings: { hidden: ["/Projects/App/.claude", "!/Projects/App/.claude/.cache"] } });
  await d.on(d.plugin.moveItems(d.items("a.md"), "human"));
  assert.equal(d.properties("a.md"), null);
  await d.on(d.app.vault.rename(d.item("a.md"), "b.md"));
  const [rename, move] = await d.history();
  assert.deepEqual([rename.type, rename.from, rename.to, move.type], ["rename", "a.md", "b.md", "move"]);
  await d.on(d.plugin.undo(move));
  assert.equal(d.properties("b.md").workspace, "agent");
  await d.on(d.app.vault.rename(d.item("Projects/App"), "Projects/New"));
  await d.settle();
  const followed = ["/Projects/New/.claude", "!/Projects/New/.claude/.cache"];
  assert.deepEqual([d.plugin.settings.hidden, saved().hidden], [followed, followed]);
  assert.deepEqual([".claude", ".claude/.cache"].map(name => d.plugin.showsHidden("Projects/New/" + name)), [true, false]);
});

test("a failed journal append is not reported as a saved snapshot or cached history", async t => {
  const { d, git, quietly } = await device(t);
  d.faults.fail("appendFile", { ...JOURNAL, code: "ENOSPC" });
  assert.equal(await quietly(() => d.plugin.saveSnapshot("Not saved")), false);
  d.faults.assertUsed();
  assert.equal(d.plugin.historyExists, false);
  assert.deepEqual(await d.history(), []);
  assert.equal(git.nudges, 0);
});

test("Git attributes updates are idempotent and preserve existing lines", async t => {
  const { d, git } = await device(t, { files: { ".gitattributes": "*.md text eol=lf\r\n" } });
  await d.on(d.plugin.addUnionLine());
  await d.settle();
  await d.on(d.plugin.addUnionLine());
  await d.settle();
  const text = d.text(".gitattributes");
  assert.match(text, /^\*\.md text eol=lf\r\n/);
  assert.equal(text.split(".split-explorer merge=union").length - 1, 1);
  assert.equal(git.nudges, 1);
});

test("a new history entry starts a fresh line after an interrupted append", async t => {
  const { d } = await device(t);
  await d.on(d.plugin.saveSnapshot("First"));
  await d.settle();
  const [journal] = d.paths().filter(path => path.endsWith(".jsonl"));
  d.disk.outside.append(journal, '{"v":1,"id":"interrupted');
  await d.settle();
  assert.equal(await d.on(d.plugin.saveSnapshot("Second")), true);
  assert.deepEqual((await d.history()).map(entry => entry.name), ["Second", "First"]);
  assert.equal(d.plugin.historyReadFailed, false);
  assert.equal(d.plugin.historyCache?.length, 2);
});

test("unreadable history is not cached as complete or used for an undo", async t => {
  const { d, sectionOf, quietly } = await device(t);
  await d.on(d.plugin.moveItems(d.items("X"), "agent"));
  const [move] = await d.history();
  d.plugin.forgetHistory();
  d.faults.fail("readFile", { ...JOURNAL, code: "EIO" });
  await quietly(() => d.plugin.undo(move));
  d.faults.assertUsed();
  assert.equal(d.plugin.historyReadFailed, true);
  assert.equal(d.plugin.historyCache, null);
  assert.equal(sectionOf("X"), "agent");
  assert.equal((await d.history()).length, 2);
  assert.equal(d.plugin.historyReadFailed, false);
});

test("undo and restore require recording so their own changes remain reversible", async t => {
  const { d, sectionOf } = await device(t);
  await d.on(d.plugin.moveItems(d.items("X"), "agent"));
  const [move, snapshot] = await d.history();
  await d.on(d.plugin.updateSettings({ history: false }));
  await d.on(d.plugin.undo(move));
  await d.on(d.plugin.restore(snapshot));
  assert.equal(d.dialog, null);
  assert.equal(sectionOf("X"), "agent");
  assert.equal((await d.history()).length, 2);
});

test("Git notification only calls the existing edit timer and status refresh, in the main window", async t => {
  const { d, git } = await device(t);
  const { window } = d.dom;
  const calls = [];
  const timer = () => { assert.ok(window.activeWindow === window); calls.push("timer"); };
  timer.cancel = () => calls.push("cancel");
  Object.assign(git, { autoCommitDebouncer: timer, commit: () => assert.fail("must not commit"), push: () => assert.fail("must not push") });
  d.app.workspace.on("obsidian-git:refresh", () => calls.push("refresh"));
  const popout = d.dom.openWindow();
  d.dom.focusWindow(popout);
  d.plugin.nudgeGit();
  assert.deepEqual(calls.splice(0), ["cancel", "timer", "refresh"]);
  assert.ok(window.activeWindow === popout);
  delete git.autoCommitDebouncer;
  d.plugin.nudgeGit();
  assert.deepEqual(calls.splice(0), ["refresh"]);
  delete d.app.plugins.plugins["obsidian-git"];
  d.plugin.nudgeGit();
  assert.deepEqual(calls, []);
});
