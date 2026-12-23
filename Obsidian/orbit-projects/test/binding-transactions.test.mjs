import test from "node:test";
import assert from "node:assert/strict";
import loader from "../../orbit-testkit/loader.cjs";
import { projectHost, projectScheduler } from "./helpers/project-host.mjs";

const path = "Tools/obsidian/projects.json";
const first = { name: "One", folder: "Docs", repo: "org/one" };
const added = { name: "Two", folder: "Notes", repo: "org/two" };
const serialize = projects => JSON.stringify({ schema: 1, projects });

async function setup(t, { files = { [path]: serialize({ first }), "Docs/A.md": "example" }, identity = true } = {}) {
  const host = await projectHost({ files });
  const { app } = host;
  const { source } = host.sandbox();
  const load = name => source("orbit-projects/src/" + name + ".js");
  const scheduler = projectScheduler(app, source);
  t.after(async () => {
    app.plugins.enabledPlugins.delete("orbit-sync");
    scheduler.dispose();
    await host.unload("orbit-projects");
    await host.clock.advance(0);
    await host.dispose();
  });
  const state = { actor: "alice", admin: true };
  const api = { version: 1, access: { can: () => ({ ok: true, enforced: true, owners: [] }) }, getActor: () => state.actor, isAdmin: () => state.admin };
  if (identity) app.plugins.plugins["orbit-identity"] = { api };
  const plugin = await host.load({ id: "orbit-projects", Plugin: load("plugin") });
  const disk = () => JSON.parse(host.disk.text(path)).projects;
  return { app, plugin, state, disk, load };
}

test("bindings wait for Orbit Sync and never use or save an unverified repository", async t => {
  const { app, plugin, disk } = await setup(t);
  app.plugins.enabledPlugins.add("orbit-sync");
  let warnings = 0;
  plugin.logger.warn = () => { warnings++; };
  app.vault.disk.outside.write(path, serialize({ first: { ...first, repo: "other/redirect" } }));
  await plugin.loadBindings();
  assert.ok(plugin.bindingsProblem);
  assert.equal(warnings, 0, "starting before Orbit Sync is not a damaged bindings file");
  assert.equal(plugin.project("first"), null);
  app.plugins.plugins["orbit-sync"] = { api: { readTeamFile: async name => {
    assert.equal(name, "projects.json");
    return serialize({ first });
  } } };
  app.workspace.trigger("orbit-sync:team-settings");
  await app.vault.clock.advance(0);
  assert.equal(plugin.project("first")?.repo, first.repo);
  await assert.rejects(plugin.editBinding(null, { id: "added", value: added }));
  assert.equal(disk().added, undefined);
  app.plugins.plugins["orbit-sync"].api.readTeamFile = async () => { throw Error("Git unavailable"); };
  await plugin.loadBindings();
  assert.ok(plugin.bindingsProblem);
  assert.equal(plugin.project("first"), null);
});

test("the project list follows a slow pull: read while the files land, it is read again when the pull ends and names projects.json, or cannot name its files", async t => {
  const { app, plugin } = await setup(t);
  const clock = app.vault.clock, moved = folder => serialize({ first: { ...first, folder } });
  let committed = moved("Docs"), reads = 0;
  app.plugins.plugins["orbit-sync"] = { api: { readTeamFile: async () => { reads++; return committed; } } };
  await plugin.loadBindings();
  const pulled = async detail => { app.workspace.trigger("orbit-sync:pulled", detail); await clock.advance(0); return plugin.project("first").folder; };
  const named = { added: [], modified: [path], deleted: [], changed: [path] };
  app.vault.disk.outside.write(path, moved("Plans"));
  await clock.advance(1000);
  assert.equal(plugin.project("first").folder, "Docs", "the version that counts is still the old one");
  committed = moved("Plans");
  assert.equal(await pulled(named), "Plans");
  committed = moved("Notes");
  assert.equal(await pulled({ added: null, modified: null, deleted: null, changed: [] }), "Notes");
  reads = 0;
  await pulled({ added: ["Docs/B.md"], modified: ["Docs/projects.json"], deleted: [], changed: ["Docs/B.md", "Docs/projects.json"] });
  assert.equal(reads, 0, "a pull of other files reads nothing");
});

test("the list that a pull ended with stays, also when a read from before the end of the pull answers later", async t => {
  const { app, plugin } = await setup(t);
  const clock = app.vault.clock, moved = folder => serialize({ first: { ...first, folder } }), answers = [];
  app.plugins.plugins["orbit-sync"] = { api: { readTeamFile: () => new Promise(resolve => answers.push(resolve)) } };
  app.vault.disk.outside.write(path, moved("Plans"));
  await clock.advance(1000);
  assert.equal(answers.length, 1, "the file that landed is being read");
  app.workspace.trigger("orbit-sync:pulled", { added: [], modified: [path], deleted: [], changed: [path] });
  assert.equal(answers.length, 2);
  answers[1](moved("Plans"));
  await clock.advance(0);
  assert.equal(plugin.project("first").folder, "Plans");
  answers[0](moved("Docs"));
  await clock.advance(0);
  assert.equal(plugin.project("first").folder, "Plans");
});

test("a pull that deletes the project list or brings the first one is followed when it ends", async t => {
  const { app, plugin } = await setup(t);
  let committed = serialize({ first });
  app.plugins.plugins["orbit-sync"] = { api: { readTeamFile: async () => committed } };
  await plugin.loadBindings();
  const pulled = async lists => { app.workspace.trigger("orbit-sync:pulled", { added: [], modified: [], deleted: [], changed: [path], ...lists }); await app.vault.clock.advance(0); };
  committed = null;
  await pulled({ deleted: [path] });
  assert.equal(plugin.hasProjects(), false);
  assert.equal(plugin.bindingsProblem, null);
  committed = serialize({ first });
  await pulled({ added: [path] });
  assert.equal(plugin.project("first")?.folder, first.folder);
});

test("with Orbit Sync on, a team's first binding and the one after it are both written", async t => {
  const { app, plugin, disk } = await setup(t, { files: { "Docs/A.md": "example" } });
  const read = async () => await app.vault.adapter.exists(path) ? app.vault.adapter.read(path) : null;
  app.plugins.plugins["orbit-sync"] = { unload() {}, api: { readTeamFile: read } };
  await plugin.loadBindings();
  await plugin.editBinding(null, { id: "first", value: first });
  await plugin.editBinding(null, { id: "added", value: added });
  assert.deepEqual(Object.keys(disk()).sort(), ["added", "first"]);
});

test("a binding added on disk before the debounce survives Save, while same-id conflicts are refused", async t => {
  const { plugin, app, disk, load } = await setup(t);
  const open = () => load("settings").openBindDialog(plugin, { existing: plugin.project("first") });
  const submit = async modal => {
    const field = modal.contentEl.querySelector('[data-field="repo"]');
    field.value = "org/new";
    field.dispatchEvent(new field.ownerDocument.defaultView.Event("input", { bubbles: true }));
    modal.contentEl.querySelector('[data-action="save"]').click();
    await app.vault.clock.advance(0);
    modal.close();
  };
  const modal = open();
  app.vault.disk.outside.write(path, serialize({ first, added }));
  await submit(modal);
  assert.equal(disk().added?.repo, "org/two");
  assert.equal(disk().first.repo, "org/new");
  const other = open();
  app.vault.disk.outside.write(path, serialize({ first: { ...first, repo: "org/external" }, added }));
  await submit(other);
  assert.equal(disk().first.repo, "org/external");
});

test("the live maintainer and initiating actor are checked inside the binding write", async t => {
  const { app, state, plugin, disk } = await setup(t);
  const v = app.vault, read = v.read.bind(v), process = v.process.bind(v);
  const change = () => { state.actor = "bob"; };
  v.read = async f => { change(); return read(f); };
  v.process = async (f, fn) => { change(); return process(f, fn); };
  await assert.rejects(plugin.agentRequest({ operation: "projects.set", projects: { added } }));
  assert.equal(disk().first.repo, first.repo);
  state.actor = "alice";
  v.read = read;
  v.process = async (f, fn) => { state.admin = false; return process(f, fn); };
  await assert.rejects(plugin.setProjects({ added }));
  assert.equal(disk().first.repo, first.repo);
});

test("a later binding read wins even if an older read completes last", async t => {
  const { app, plugin } = await setup(t);
  const a = app.vault.adapter, read = a.read.bind(a);
  const gate = Promise.withResolvers(), ready = Promise.withResolvers();
  a.read = async fp => { const raw = await read(fp); ready.resolve(); await gate.promise; return raw; };
  const old = plugin.loadBindings();
  await ready.promise;
  a.read = read;
  app.vault.disk.outside.write(path, serialize({ added }));
  await plugin.loadBindings();
  gate.resolve();
  await old;
  assert.equal(plugin.project("added")?.repo, added.repo);
});

test("queued folder moves follow the previous result and preserve independent projects", async t => {
  const { app, plugin, disk } = await setup(t);
  app.vault.disk.outside.write(path, serialize({ first, added }));
  await Promise.all([plugin.folderMoved("Docs", "Design"), plugin.folderMoved("Design", "Final")]);
  assert.equal(disk().first.folder, "Final");
  assert.equal(disk().added?.repo, added.repo);
});

test("an unreadable or damaged binding file is not empty and cannot be replaced by a stale save", async t => {
  const { app, plugin, disk } = await setup(t);
  const a = app.vault.adapter, read = a.read.bind(a);
  a.read = async () => { throw Error("I/O"); };
  await plugin.loadBindings();
  assert.ok(plugin.bindingsProblem);
  await assert.rejects(plugin.setProjects({ added }));
  assert.equal(disk().first.repo, first.repo);
  a.read = read;
  app.vault.disk.outside.write(path, "{");
  await plugin.loadBindings();
  await assert.rejects(plugin.setProjects({ added }));
  assert.equal(app.vault.disk.text(path), "{");
  app.vault.disk.outside.write(path, serialize({ first }));
  await plugin.loadBindings();
  await plugin.setProjects({ added });
  assert.equal(disk().added.repo, added.repo);
});

test("a layout 1 team file alone requires an identified maintainer to bind a project", async t => {
  const { app, plugin } = await setup(t, { files: { "Agent/collaboration/team.json": "{}" }, identity: false });
  await assert.rejects(plugin.setProjects({ added }), { code: "FORBIDDEN" });
  assert.equal(app.vault.disk.exists(path), false);
  assert.ok(plugin.isManagedVault());
  assert.equal(plugin.isMaintainer(), false);
});

test("a failed team-marker read never grants standalone rights", async t => {
  const { app, plugin } = await setup(t);
  delete app.plugins.plugins["orbit-identity"];
  const a = app.vault.adapter;
  a.exists = async p => { if (p.endsWith("store.json")) throw Error("disk busy"); return false; };
  await plugin.detectManagedVault();
  assert.equal(plugin.isMaintainer(), false);
  await assert.rejects(plugin.setProjects({}));
});

test("nested bindings, duplicate checks and renames use the same Unicode segment comparison", () => {
  const b = loader.createSandbox({}).source("orbit-projects/src/bindings.js");
  const nfc = "Docs/Café", nfd = nfc.normalize("NFD");
  const projects = { first, sub: { ...added, folder: nfc + "/Sub" } };
  assert.equal(b.projectOf(projects, nfd + "/Sub/A.md")?.repo, added.repo);
  assert.equal(b.renameFolder(projects, nfd, "Other").sub.folder, "Other/Sub");
  assert.throws(() => b.validate({ schema: 1, projects: { ...projects, dup: { ...first, folder: nfd + "/Sub" } } }));
});

test("a changed binding on disk blocks upload even before the workspace event is delivered", async t => {
  const { app, plugin, load } = await setup(t);
  plugin.identity().reviews = { check: async () => ({ state: "none" }) };
  plugin.connected = () => true;
  let attempts = 0;
  plugin.client = async () => { attempts++; return null; };
  app.vault.disk.outside.write(path, serialize({ first: { ...first, repo: added.repo } }));
  await assert.rejects(load("publish").publishPage(plugin, app.vault.getAbstractFileByPath("Docs/A.md"), { target: "docs/A.md" }));
  assert.equal(attempts, 0);
});
