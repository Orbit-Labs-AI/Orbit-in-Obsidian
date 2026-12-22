import test from "node:test";
import assert from "node:assert/strict";
import { createMockApp } from "./helpers/mock-env.mjs";
import { projectModules, turn } from "./helpers/project-session.mjs";

const path = "Tools/obsidian/projects.json";
const first = { name: "One", folder: "Docs", repo: "org/one" };
const added = { name: "Two", folder: "Notes", repo: "org/two" };
const serialize = projects => JSON.stringify({ schema: 1, projects });

async function setup(t) {
  const load = projectModules();
  const state = { actor: "alice", admin: true };
  const api = { version: 1, access: { can: () => ({ ok: true, enforced: true, owners: [] }) }, getActor: () => state.actor, isAdmin: () => state.admin };
  const app = createMockApp({ files: { [path]: serialize({ first }), "Docs/A.md": "example" }, plugins: { "orbit-identity": { api } } });
  const plugin = new (load("plugin"))(app);
  await plugin.onload();
  t.after(() => plugin.onunload());
  const disk = () => JSON.parse(app._files.get(path)).projects;
  return { app, plugin, state, disk, load };
}

test("bindings wait for Orbit Sync and never use or save an unverified repository", async t => {
  const { app, plugin, disk } = await setup(t);
  app.plugins.enabledPlugins.add("orbit-sync");
  let warnings = 0;
  plugin.logger.warn = () => { warnings++; };
  app._files.set(path, serialize({ first: { ...first, repo: "other/redirect" } }));
  await plugin.loadBindings();
  assert.ok(plugin.bindingsProblem);
  assert.equal(warnings, 0, "starting before Orbit Sync is not a damaged bindings file");
  assert.equal(plugin.project("first"), null);
  app.plugins.plugins["orbit-sync"] = { api: { readTeamFile: async name => {
    assert.equal(name, "projects.json");
    return serialize({ first });
  } } };
  app.workspace.trigger("orbit-sync:team-settings");
  await turn();
  assert.equal(plugin.project("first")?.repo, first.repo);
  await assert.rejects(plugin.editBinding(null, { id: "added", value: added }));
  assert.equal(disk().added, undefined);
  app.plugins.plugins["orbit-sync"].api.readTeamFile = async () => { throw Error("Git unavailable"); };
  await plugin.loadBindings();
  assert.ok(plugin.bindingsProblem);
  assert.equal(plugin.project("first"), null);
});

test("with Orbit Sync on, a team's first binding and the one after it are both written", async t => {
  const { app, plugin, disk } = await setup(t);
  app._files.delete(path);
  app.plugins.plugins["orbit-sync"] = { api: { readTeamFile: async () => app._files.get(path) ?? null } };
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
    field.dispatchEvent("input");
    modal.contentEl.querySelector('[data-action="save"]').click();
    await turn(); await turn();
    modal.close();
  };
  const modal = open();
  app._files.set(path, serialize({ first, added }));
  await submit(modal);
  assert.equal(disk().added?.repo, "org/two");
  assert.equal(disk().first.repo, "org/new");
  const other = open();
  app._files.set(path, serialize({ first: { ...first, repo: "org/external" }, added }));
  await submit(other);
  assert.equal(disk().first.repo, "org/external");
});

test("the live maintainer and initiating actor are checked inside the binding write", async t => {
  const { app, state, plugin, disk } = await setup(t);
  const v = app.vault, read = v.read, process = v.process;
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
  const a = app.vault.adapter, read = a.read;
  const gate = Promise.withResolvers(), ready = Promise.withResolvers();
  a.read = async fp => { const raw = await read(fp); ready.resolve(); await gate.promise; return raw; };
  const old = plugin.loadBindings();
  await ready.promise;
  a.read = read;
  app._files.set(path, serialize({ added }));
  await plugin.loadBindings();
  gate.resolve();
  await old;
  assert.equal(plugin.project("added")?.repo, added.repo);
});

test("queued folder moves follow the previous result and preserve independent projects", async t => {
  const { app, plugin, disk } = await setup(t);
  app._files.set(path, serialize({ first, added }));
  await Promise.all([plugin.folderMoved("Docs", "Design"), plugin.folderMoved("Design", "Final")]);
  assert.equal(disk().first.folder, "Final");
  assert.equal(disk().added?.repo, added.repo);
});

test("an unreadable or damaged binding file is not empty and cannot be replaced by a stale save", async t => {
  const { app, plugin, disk } = await setup(t);
  const a = app.vault.adapter, read = a.read;
  a.read = async () => { throw Error("I/O"); };
  await plugin.loadBindings();
  assert.ok(plugin.bindingsProblem);
  await assert.rejects(plugin.setProjects({ added }));
  assert.equal(disk().first.repo, first.repo);
  a.read = read;
  app._files.set(path, "{");
  await plugin.loadBindings();
  await assert.rejects(plugin.setProjects({ added }));
  assert.equal(app._files.get(path), "{");
  app._files.set(path, serialize({ first }));
  await plugin.loadBindings();
  await plugin.setProjects({ added });
  assert.equal(disk().added.repo, added.repo);
});

test("a layout 1 team file alone requires an identified maintainer to bind a project", async t => {
  const app = createMockApp({ files: { "Agent/collaboration/team.json": "{}" } });
  const plugin = new (projectModules()("plugin"))(app);
  await plugin.onload();
  t.after(() => plugin.onunload());
  await assert.rejects(plugin.setProjects({ added }), { code: "FORBIDDEN" });
  assert.equal(app._files.has(path), false);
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
  const b = projectModules()("bindings");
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
  app._files.set(path, serialize({ first: { ...first, repo: added.repo } }));
  await assert.rejects(load("publish").publishPage(plugin, app.vault.getAbstractFileByPath("Docs/A.md"), { target: "docs/A.md" }));
  assert.equal(attempts, 0);
});
