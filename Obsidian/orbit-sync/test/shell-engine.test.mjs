import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, unlinkSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { makeApp, loadPlugin, changeBus, notices } from "./shell-host.mjs";

const require = createRequire(import.meta.url);
const { execFile } = require("node:child_process");
const { createGit } = require("../src/git");
const { scratchRepos } = require("./engine-helpers.cjs");
const { PathMoves } = require("../../orbit-collab-core/path-moves");
const { GitHistory } = require("../../orbit-core/node/git-history");
const { noteRemovals, storeRemovals } = require("../../orbit-core/collab/store-removals");

const busTurn = () => new Promise(resolve => setTimeout(resolve, 120));

async function wiredEngine() {
  const s = scratchRepos("orbit-sync-shell-engine-");
  const app = makeApp();
  const plugin = await loadPlugin({ app });
  plugin.claim = () => {};
  const engine = plugin.createEngine(s.bob, "git");
  engine.git = createGit({ execFile, cwd: s.bob, binary: "git", env: s.env });
  plugin.engine = engine;
  const events = [], bus = [];
  const trigger = app.workspace.trigger.bind(app.workspace);
  app.workspace.trigger = (name, ...args) => { if (name.startsWith("orbit-sync:")) events.push({ name, detail: args[0] }); return trigger(name, ...args); };
  changeBus(app).subscribe(["git.head", "sync.delivery", "sync.state"], (detail, kind) => bus.push({ kind, detail }));
  return { s, app, plugin, engine, events, bus, done: () => { plugin.unloadAll(); s.cleanup(); } };
}

test("The engine's pull reaches Orbit Sync's events through the plugin's hooks: pulling, then one pulled with its lists, and git.head from another device", async () => {
  const { s, plugin, engine, events, bus, done } = await wiredEngine();
  try {
    await engine.cycle("manual");
    await busTurn();
    events.length = 0; bus.length = 0;
    await engine.cycle("timer");
    await busTurn();
    assert.deepEqual(events.filter(item => item.name !== "orbit-sync:changed"), [], "a poll that fetched nothing announces nothing");
    assert.deepEqual(bus.filter(item => item.kind === "git.head"), []);
    s.commitAs(s.maint, "maint", { "notes/maint.md": "maint\n", "notes/a.md": null });
    const seen = [];
    const announce = plugin.announcePulling.bind(plugin);
    plugin.announcePulling = detail => { seen.push(plugin.statusInfo().state); announce(detail); };
    await engine.cycle("timer");
    await busTurn();
    assert.deepEqual(seen, ["syncing"], "a background pull shows while it pulls");
    const pulls = events.filter(item => item.name === "orbit-sync:pulling" || item.name === "orbit-sync:pulled");
    assert.deepEqual(pulls.map(item => item.name), ["orbit-sync:pulling", "orbit-sync:pulled"]);
    const after = s.head(s.bob);
    assert.deepEqual(pulls[0].detail, { before: pulls[1].detail.before, target: after, added: ["notes/maint.md"], modified: [], deleted: ["notes/a.md"] });
    assert.deepEqual({ ...pulls[1].detail, at: 0 }, { changed: ["notes/a.md", "notes/maint.md"], before: pulls[0].detail.before, after, added: ["notes/maint.md"], modified: [], deleted: ["notes/a.md"], unfinished: false, at: 0 });
    assert.deepEqual(bus.filter(item => item.kind === "git.head").map(item => ({ ...item.detail })), [{ before: pulls[0].detail.before, after, added: ["notes/maint.md"], modified: [], deleted: ["notes/a.md"], own: false }]);
    assert.equal(plugin.statusInfo().state, "synced");
  } finally { done(); }
});

test("From the moment the engine's pull begins until its commits are read, nobody is told where a page went", async () => {
  const { s, app, engine, done } = await wiredEngine(), told = [], trigger = app.workspace.trigger;
  const moves = new PathMoves({ app, git: new GitHistory({ root: s.bob, gitPath: "git" }), index: null }), places = () => ["notes/plan.md", "notes/list.md"].map(path => moves.resolve(path));
  try {
    s.commitAs(s.maint, "maint", { "notes/plan.md": "plan\n1\n2\n3\n", "notes/list.md": "list\n4\n5\n6\n" });
    s.commitAs(s.maint, "maint", { "notes/plan.md": null, "old/plan.md": "plan\n1\n2\n3\n", "notes/list.md": null, "work/list.md": "list\n4\n5\n6\n" });
    await engine.cycle("manual");
    app.vault.getAbstractFileByPath = path => (existsSync(join(s.bob, path)) ? { path } : null);
    await moves.start();
    assert.deepEqual(places(), ["old/plan.md", "work/list.md"]);
    s.commitAs(s.maint, "maint", { "notes/plan.md": "another plan\n" });
    s.commitAs(s.maint, "maint", { "notes/plan.md": null });
    app.workspace.trigger = (name, ...args) => { const out = trigger(name, ...args); if (name.startsWith("orbit-sync:pull")) told.push([name, ...places()]); return out; };
    await engine.cycle("timer");
    await moves.refresh();
    assert.deepEqual(told, [["orbit-sync:pulling", null, null], ["orbit-sync:pulled", null, null]]);
    assert.deepEqual([places(), await moves.current()], [[null, "work/list.md"], true], "the page that had the name last is gone, not the older one");
  } finally { moves.dispose(); done(); }
});

test("A pull takes its turn in Obsidian's queues: renames wait, the pulled files land between two file operations, and Obsidian knows them before the next rename", async () => {
  const s = scratchRepos("orbit-sync-shell-queues-"), app = makeApp(), order = [];
  const queueOf = name => {
    let last = Promise.resolve();
    return work => (last = last.then(async () => { order.push(`${name} begins`); await work(); order.push(`${name} ends`); }));
  };
  app.vault.adapter.queue = queueOf("file turn");
  app.vault.adapter.reconcileInternalFile = async path => { order.push(`Obsidian reads ${path}`); };
  app.fileManager = { updateQueue: { queue: queueOf("rename turn") } };
  const plugin = await loadPlugin({ app });
  try {
    plugin.claim = () => {};
    const engine = plugin.createEngine(s.bob, "git"), { land } = engine.git, disk = engine.fs;
    engine.git = createGit({ execFile, cwd: s.bob, binary: "git", env: s.env, land });
    engine.fs = { ...disk, link: (from, to) => { if (to.endsWith("a.md")) order.push("the pulled file lands"); return disk.link(from, to); } };
    await engine.cycle("manual");
    s.commitAs(s.maint, "maint", { "notes/a.md": "a, by maint\n" });
    order.length = 0;
    await engine.cycle("timer");
    const rename = app.fileManager.updateQueue.queue(async () => { order.push("a file is renamed"); });
    await rename;
    assert.deepEqual(order, [
      "rename turn begins", "file turn begins", "the pulled file lands", "file turn ends", "file turn begins", "file turn ends", "file turn begins", "Obsidian reads notes/a.md", "file turn ends", "rename turn ends",
      "rename turn begins", "a file is renamed", "rename turn ends",
    ]);
    assert.equal(s.read(s.bob, "notes/a.md"), "a, by maint\n");
    const holding = engine.hooks.holdRenames();
    await holding;
    plugin.unloadAll();
    await app.fileManager.updateQueue.queue(async () => { order.push("renamed after the unload"); });
    assert.equal(order.at(-2), "renamed after the unload", "an unloaded plugin holds no rename back");
  } finally { plugin.unloadAll(); s.cleanup(); }
});

test("A record that another Orbit plugin wrote down as removed reaches the team unasked; one that nobody wrote down waits", async () => {
  const { s, app, engine, done } = await wiredEngine(), [written, lost] = ["a", "b"].map(name => `Collaboration/records/publications/${name}.json`);
  try {
    s.commitAs(s.maint, "records", { [written]: "1\n", [lost]: "2\n" });
    await engine.cycle("manual");
    noteRemovals(app, [[written, "1\n"]]);
    for (const path of [written, lost]) unlinkSync(join(s.bob, path));
    engine.dirty = true;
    await engine.cycle("manual");
    assert.deepEqual(engine.status().heldDeletes?.paths, [lost]);
    assert.deepEqual([s.remoteText(written), s.remoteText(lost), storeRemovals(app).noted([written])], [null, "2\n", []]);
  } finally { done(); }
});

test("An own commit and its push reach the bus as delivery and git.head, and api.delivery answers what the engine knows of the path", async () => {
  const { s, plugin, engine, events, bus, done } = await wiredEngine();
  try {
    await engine.cycle("manual");
    await busTurn();
    events.length = 0; bus.length = 0;
    s.write(s.bob, "notes/bob.md", "bob\n");
    engine.touch("notes/bob.md");
    assert.equal(plugin.api.delivery("notes/bob.md"), "local");
    await engine.cycle("change");
    await busTurn();
    const deliveries = bus.filter(item => item.kind === "sync.delivery").map(item => [item.detail.state, [...item.detail.paths]]);
    assert.deepEqual(deliveries, [["committed", ["notes/bob.md"]], ["pushed", ["notes/bob.md"]]]);
    const heads = bus.filter(item => item.kind === "git.head").map(item => item.detail);
    assert.equal(heads.length, 1);
    assert.equal(heads[0].own, true);
    assert.deepEqual([...heads[0].added], ["notes/bob.md"]);
    assert.ok(events.some(item => item.name === "orbit-sync:pushed" && item.detail.paths.includes("notes/bob.md")));
    assert.equal(plugin.api.delivery("notes/bob.md"), "pushed");
    assert.equal(s.remoteText("notes/bob.md"), "bob\n");
  } finally { done(); }
});

test("Someone editing anywhere makes the engine poll at the team-active pace, through the plugin's presence", async () => {
  const { plugin, engine, done } = await wiredEngine();
  try {
    assert.equal(engine.teamActive(), false);
    plugin.presence.editing.set("notes/a.md", new Map([["alice", { login: "alice", section: "", session: "s1", at: Date.now() }]]));
    assert.equal(engine.teamActive(), true);
  } finally { done(); }
});

test("a file of the member that made way for the team's version is named in a notice, with the copy that holds it", async () => {
  const { engine, done } = await wiredEngine(), copy = name => `notes/${name} (conflict bob 2026-12-23 0914).md`;
  try {
    notices.length = 0;
    engine.hooks.onSetAside([{ path: "notes/plan.md", copy: copy("plan") }]);
    engine.hooks.onSetAside(["a", "b"].map(name => ({ path: `notes/${name}.md`, copy: copy(name) })));
    assert.deepEqual(notices, [
      "The team's version of “plan” took its place here. What you had there is safe beside it, in “plan (conflict bob 2026-12-23 0914)”.",
      "The team's versions of 2 files took their place here. Yours are safe beside them, with “conflict” in their names.",
    ]);
  } finally { done(); }
});
