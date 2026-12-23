import test from "node:test";
import assert from "node:assert/strict";
import { doc, win, makeApp, makeEngine, loadPlugin, withEngine, changeBus } from "./shell-host.mjs";

const changedEvents = app => app.workspace.triggered.filter(item => item.name === "orbit-sync:changed").length;
const published = plugin => {
  const calls = [];
  const original = plugin.publish.bind(plugin);
  plugin.publish = (kind, detail) => { calls.push({ kind, detail }); original(kind, detail); };
  return calls;
};
const domHandler = (plugin, target, name) => plugin.domEvents.filter(item => item.target === target && item.name === name).map(item => item.handler);

test("A background poll that pulls nothing changes neither the status bar nor fires orbit-sync:changed nor publishes a state", async () => {
  const app = makeApp();
  const plugin = await loadPlugin({ app });
  const engine = withEngine(plugin);
  const minute = Date.UTC(2026, 10, 22, 8, 0);
  engine.set({ state: "synced", at: minute });
  const before = changedEvents(app), calls = published(plugin), label = plugin.statusLabel.textContent;
  for (let poll = 1; poll <= 5; poll++) {
    engine.set({ state: "synced", message: "", detail: "", at: minute + poll * 5000, ahead: 0, behind: 0, reason: poll % 2 ? "timer" : "hot" });
    assert.equal(plugin.statusEl.classList.contains("is-syncing"), false);
  }
  assert.equal(changedEvents(app), before);
  assert.deepEqual(calls.filter(call => call.kind === "sync.state"), []);
  assert.equal(plugin.statusLabel.textContent, label);
  plugin.unloadAll();
});

test("The status spins and announces syncing while the engine commits, pulls or pushes, for a background sync as for one the member asked for", async () => {
  const app = makeApp();
  const plugin = await loadPlugin({ app });
  const engine = withEngine(plugin);
  engine.set({ state: "synced", at: 1 });
  const calls = published(plugin), before = changedEvents(app);
  engine.set({ state: "syncing", reason: "manual" });
  assert.equal(plugin.statusEl.classList.contains("is-syncing"), true);
  engine.set({ state: "synced", at: 2 });
  engine.set({ state: "syncing", reason: "timer" });
  assert.equal(plugin.statusEl.classList.contains("is-syncing"), true, "a background pull shows while it pulls");
  engine.set({ state: "synced" });
  assert.deepEqual(calls.filter(call => call.kind === "sync.state").map(call => call.detail.state), ["syncing", "synced", "syncing", "synced"]);
  assert.equal(changedEvents(app) - before, 4);
  plugin.unloadAll();
});

test("A poll that fails keeps showing the failure instead of flickering through syncing", async () => {
  const plugin = await loadPlugin();
  const engine = withEngine(plugin);
  engine.set({ state: "offline", message: "Offline" });
  engine.set({ state: "syncing", reason: "timer" });
  assert.equal(plugin.statusInfo().state, "offline");
  assert.equal(plugin.api.status().state, "offline");
  engine.set({ state: "offline", message: "Offline" });
  engine.set({ state: "syncing", reason: "manual" });
  assert.equal(plugin.statusInfo().state, "syncing", "a sync the member asked for shows while it works");
  plugin.unloadAll();
});

test("The visible sync state reaches the change bus as sync.state once per change", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const app = makeApp();
  const plugin = await loadPlugin({ app });
  const engine = withEngine(plugin);
  const seen = [];
  changeBus(app).subscribe(["sync.state"], detail => seen.push(detail.state));
  engine.set({ state: "syncing", reason: "change" });
  engine.set({ state: "synced", at: 5 });
  t.mock.timers.tick(200);
  assert.deepEqual(seen, ["synced"], "states published within one frame merge to the latest");
  plugin.unloadAll();
});

test("Coming back to the window starts one sync, not one for focus and another for visibility", async () => {
  const plugin = await loadPlugin();
  const engine = withEngine(plugin);
  engine.state.at = 0;
  for (const handler of domHandler(plugin, win, "focus")) handler({ type: "focus" });
  for (const handler of domHandler(plugin, doc, "visibilitychange")) handler({ type: "visibilitychange" });
  assert.deepEqual(engine.syncs, ["focus"]);
  plugin.unloadAll();
});

test("Network recovery and waking from sleep start a sync at once, also while offline", async t => {
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: 1_000_000 });
  const plugin = await loadPlugin();
  const engine = withEngine(plugin);
  engine.state.state = "offline";
  for (const handler of domHandler(plugin, win, "online")) handler({ type: "online" });
  assert.deepEqual(engine.reconnects, ["online"]);
  t.mock.timers.tick(20000);
  assert.deepEqual(engine.reconnects, ["online"], "a regular tick is no wake");
  plugin.lastTickAt = Date.now() - 5 * 60000;
  t.mock.timers.tick(20000);
  assert.deepEqual(engine.reconnects, ["online", "wake"]);
  plugin.unloadAll();
});

test("Input after an idle spell brings the fetch interval back at once", async () => {
  const plugin = await loadPlugin();
  const engine = withEngine(plugin);
  plugin.lastInput = Date.now() - 3 * 60000;
  plugin.noteInput({ type: "keydown" });
  plugin.noteInput({ type: "pointerdown" });
  assert.deepEqual(engine.wakes, ["input"]);
  plugin.unloadAll();
});

test("The heading under the cursor is read again only when the cursor's line or the note's line count changes, not from line 0 on every keystroke", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: 2_000_000 });
  const plugin = await loadPlugin();
  const lines = Array.from({ length: 3000 }, (_, index) => (index % 100 === 0 ? `## Part ${index / 100}` : `text ${index}`));
  let reads = 0;
  const editor = { cursor: 2950, getCursor() { return { line: this.cursor }; }, lineCount: () => lines.length, getLine: index => { reads++; return lines[index]; } };
  const file = { path: "Notes/Long.md" };
  plugin.lastTyping = Date.now();
  for (let key = 0; key < 50; key++) {
    t.mock.timers.tick(100);
    plugin.lastTyping = Date.now();
    plugin.noteEdit(editor, file);
  }
  assert.equal(plugin.tracker.live.get(file.path)?.section ?? [...plugin.tracker.live.values()][0]?.section, "Part 29");
  assert.ok(reads < 3 * 2951 + 50 * 2, `expected at most three scans of the note in five seconds of typing, read ${reads} lines`);
  const scans = reads;
  editor.cursor = 2960;
  t.mock.timers.tick(600);
  plugin.lastTyping = Date.now();
  plugin.noteEdit(editor, file);
  assert.ok(reads - scans > 2900, "a new cursor line reads the note again");
  plugin.unloadAll();
});

test("Pulls announce orbit-sync:pulling and orbit-sync:pulled with their lists and publish git.head; a pull without lists says the lists are unknown", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const app = makeApp();
  const plugin = await loadPlugin({ app });
  withEngine(plugin);
  const heads = [];
  const pulledCount = () => app.workspace.triggered.filter(item => item.name === "orbit-sync:pulled").length;
  changeBus(app).subscribe(["git.head"], detail => heads.push(detail));
  plugin.announcePulling({ before: "a", target: "b", added: ["n.md"], modified: [], deleted: ["o.md"] });
  await plugin.afterIntegrate({ changed: ["n.md", "o.md"], before: "a", after: "b", added: ["n.md"], modified: [], deleted: ["o.md"], git: null });
  assert.equal(pulledCount(), 0, "the follow-up of a pull announces nothing itself");
  plugin.announcePulled({ before: "a", after: "b", target: "b", added: ["n.md"], modified: [], deleted: ["o.md"], changed: ["n.md", "o.md"], failed: false, at: 7 });
  const names = app.workspace.triggered.map(item => item.name).filter(name => name.startsWith("orbit-sync:pull"));
  assert.deepEqual(names, ["orbit-sync:pulling", "orbit-sync:pulled"]);
  const pulled = app.workspace.triggered.find(item => item.name === "orbit-sync:pulled").args[0];
  assert.deepEqual(pulled, { changed: ["n.md", "o.md"], before: "a", after: "b", added: ["n.md"], modified: [], deleted: ["o.md"], unfinished: false, at: 7 });
  t.mock.timers.tick(200);
  assert.deepEqual(heads.map(head => ({ ...head })), [{ before: "a", after: "b", added: ["n.md"], modified: [], deleted: ["o.md"], own: false }]);
  plugin.announcePulled({ changed: ["x.md"], before: "b", after: "c" });
  t.mock.timers.tick(200);
  assert.equal(heads[1].added, null);
  plugin.announcePulling({ before: "c", target: "d", added: ["y.md"], modified: [], deleted: [] });
  plugin.announcePulled({ before: "c", after: "c", target: "d", added: [], modified: [], deleted: [], changed: [], failed: true, unfinished: true });
  t.mock.timers.tick(200);
  assert.equal(pulledCount(), 3, "a fast-forward that failed still closes the pull it announced");
  assert.equal(app.workspace.triggered.findLast(item => item.name === "orbit-sync:pulled").args[0].unfinished, true, "and says that its files may be there");
  assert.equal(heads.length, 2, "a pull that moved no head publishes no git.head");
  let tabChecks = 0;
  plugin.layoutSync.refreshTabs = async () => { tabChecks++; };
  await plugin.afterIntegrate({ changed: ["Collaboration/state/accounts/alice/workspace--1a2b3c4d-5e6f-4a7b-9c8d-0e1f2a3b4c5d.json"], before: "c", git: null });
  assert.equal(tabChecks, 1, "a pull of the account's tabs looks for newer tabs");
  plugin.unloadAll();
});

test("Own commits and pushes publish their delivery, and api.delivery answers the engine's state for a path", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const app = makeApp();
  const plugin = await loadPlugin({ app });
  assert.equal(plugin.api.delivery("a.md"), "local");
  const engine = withEngine(plugin, makeEngine({ delivery: path => (path === "a.md" ? "pushed" : path === "b.md" ? "committed" : "bogus") }));
  assert.equal(plugin.api.delivery("a.md"), "pushed");
  assert.equal(plugin.api.delivery("b.md"), "committed");
  assert.equal(plugin.api.delivery("c.md"), "local");
  const deliveries = [], heads = [];
  changeBus(app).subscribe(["sync.delivery"], detail => deliveries.push(detail));
  changeBus(app).subscribe(["git.head"], detail => heads.push(detail));
  plugin.announceCommit(["a.md"], {});
  t.mock.timers.tick(200);
  plugin.announceCommit(["b.md"], { before: "1", after: "2", added: ["b.md"], modified: [], deleted: [] });
  t.mock.timers.tick(200);
  plugin.announcePushed({ paths: ["a.md", "b.md"] });
  t.mock.timers.tick(200);
  assert.deepEqual(deliveries.map(item => [item.state, [...item.paths]]), [["committed", ["a.md"]], ["committed", ["b.md"]], ["pushed", ["a.md", "b.md"]]]);
  assert.equal(heads.length, 1, "an own commit without its lists does not tell every reader to recompute");
  assert.equal(heads[0].own, true);
  assert.ok(app.workspace.triggered.some(item => item.name === "orbit-sync:pushed"));
  void engine;
  plugin.unloadAll();
});

test("The remote-head probe asks Orbit Projects only while the team setting is on, and stops for the session once GitHub's answers ignore the condition", async () => {
  const asked = [];
  let sha = "abc";
  const projects = { api: { remoteHead: async request => { asked.push(request); return { sha, changed: true }; } } };
  const app = makeApp({ plugins: { "orbit-projects": projects } });
  const plugin = await loadPlugin({ app });
  const remote = { url: "https://github.com/example-org/team-vault.git", branch: "collab" };
  let managed = false;
  plugin.configSync = { teamSettings: () => ({ managed, editable: true }) };
  assert.equal(await plugin.remoteHead(remote), null);
  await plugin.updateTeam({ remoteHeadProbe: true });
  assert.deepEqual(plugin.saves.at(-1), { remoteHeadProbe: true });
  assert.equal(await plugin.remoteHead(remote), null, "a value the team does not manage turns no probe on");
  assert.equal(asked.length, 0);
  managed = true;
  assert.deepEqual(await plugin.remoteHead(remote), { sha: "abc", changed: true });
  assert.deepEqual(asked[0], { repo: "example-org/team-vault", branch: "collab" });
  assert.deepEqual(await plugin.remoteHead({ url: "git@github.com:example-org/team-vault.git", branch: "collab" }), { sha: "abc", changed: true });
  await plugin.remoteHead(remote);
  assert.equal(await plugin.remoteHead(remote), null, "three unchanged answers that claim a change stop the probe");
  const count = asked.length;
  sha = "def";
  assert.equal(await plugin.remoteHead(remote), null);
  assert.equal(asked.length, count);
  assert.equal(await plugin.remoteHead({ url: "https://gitlab.com/a/b.git", branch: "collab" }), null);
  plugin.unloadAll();
});

test("Orbit Sync's team settings come from its data.json and apply without reloading the plugin", async () => {
  const plugin = await loadPlugin();
  assert.deepEqual(plugin.team, { remoteHeadProbe: false });
  plugin.data = { remoteHeadProbe: true };
  await plugin.onExternalSettingsChange();
  assert.deepEqual(plugin.team, { remoteHeadProbe: true });
  plugin.unloadAll();
});

test("An editor change that no input of the member preceded is a pulled or merged text, not editing", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: 3_000_000 });
  const plugin = await loadPlugin();
  const editor = { getCursor: () => ({ line: 1 }), lineCount: () => 3, getLine: index => ["# A", "text", "more"][index] };
  plugin.noteInput({ type: "keydown" });
  t.mock.timers.tick(2000);
  plugin.noteEdit(editor, { path: "a.md" });
  assert.equal(plugin.tracker.live.size, 0);
  plugin.noteInput({ type: "beforeinput" });
  plugin.noteEdit(editor, { path: "a.md" });
  assert.equal(plugin.tracker.live.size, 1);
  plugin.unloadAll();
});

test("The session check runs only while a session is live or waits for its commit, and stops with the last of them", async t => {
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: 4_000_000 });
  const plugin = await loadPlugin();
  const editor = { getCursor: () => ({ line: 1 }), lineCount: () => 3, getLine: index => ["# A", "text", "more"][index] };
  plugin.noteInput({ type: "keydown" });
  plugin.noteEdit(editor, { path: "a.md" });
  assert.ok(plugin.sessionTimer);
  plugin.tracker.live.clear();
  plugin.tracker.ended.length = 0;
  t.mock.timers.tick(1500);
  assert.equal(plugin.sessionTimer, null);
  plugin.unloadAll();
});

test("Presence pills are refreshed only while the window shows", async t => {
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: 5_000_000 });
  const plugin = await loadPlugin();
  let renders = 0;
  plugin.renderPresence = () => { renders++; };
  plugin.pillsShown = true;
  doc.hidden = true;
  t.mock.timers.tick(20000);
  assert.equal(renders, 0);
  doc.hidden = false;
  t.mock.timers.tick(20000);
  assert.equal(renders, 1);
  plugin.unloadAll();
});
