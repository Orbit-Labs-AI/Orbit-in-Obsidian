"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createIdentityHost, TFile } = require("./helpers/identity-host.cjs");

const PLAN = "Notes/Plan.md", TEXT = "---\nOwner: alice\n---\n\nText\n";
const VAULT = {
  "Collaboration/store.json": "{\"schema\":1}\n", "Tools/obsidian/sync.json": JSON.stringify({ maintainers: ["carol"] }),
  "Tools/obsidian/access.json": JSON.stringify({ schema: 1, enforce: true, rules: {} }), [PLAN]: TEXT,
};

async function device(t, login, files, options = {}) {
  const host = await createIdentityHost({ login, files, ...options });
  t.after(() => { if (!host.plugin.disposed) host.plugin.unload(); });
  host.app.metadataCache.getFileCache = file => (file?.path === PLAN ? { frontmatter: { Owner: "alice" } } : null);
  host.vault.read = async file => host.vault.files.get(file.path);
  host.resolveModule("../../orbit-collab-core/markdown").splitFrontmatter = () => ({ properties: { Owner: "alice" } });
  host.vault.adapter.append = async (path, text) => { host.vault.files.set(path, (host.vault.files.get(path) || "") + text); };
  host.vault.adapter.getBasePath = () => "/synthetic/none";
  await host.plugin.onload();
  await host.layout();
  await host.clock.advance(1000);
  return host;
}
const verdict = (host, actor) => { const { ok, reason } = host.plugin.api.access.can("edit", PLAN, { actor }); return ok ? "may edit" : reason; };
async function save(host, change) {
  host.plugin.openDocumentPolicy(new TFile(PLAN));
  const dialog = host.state.modals.at(-1);
  await host.settle();
  Object.assign(dialog.draft, change);
  await dialog.submit();
  await host.settle();
  return dialog;
}

test("a page that its owner restricts in the dialog is restricted at once, after a restart and on every other device, and its text stays as it is", async t => {
  const alice = await device(t, "alice", VAULT);
  assert.equal(verdict(alice, "bob"), "may edit");
  const told = alice.count("orbit-access:changed"), dialog = await save(alice, { permission: "owner" });
  assert.equal(dialog.closed, true);
  assert.equal(verdict(alice, "bob"), "document");
  assert.ok(alice.count("orbit-access:changed") > told, "open notes and boards ask again");
  assert.equal(alice.vault.files.get(PLAN), TEXT);
  const files = Object.fromEntries(alice.vault.files);
  for (const login of ["alice", "bob"]) {
    const later = await device(t, login, files);
    assert.deepEqual([verdict(later, "bob"), verdict(later, "alice"), verdict(later, "carol")], ["document", "may edit", "may edit"], login);
  }
});

test("whether somebody restricted a page as a maintainer is asked of Orbit Sync, and as long as it cannot tell the page stays closed", async t => {
  const written = { schema: 1, eventId: "3f2b8c1e-5a6d-4e7f-9a1b-2c3d4e5f6a7b", kind: "doc-meta", op: "update", path: PLAN, at: "2026-12-01T08:00:00.000Z", seq: 1, actor: "dave", device: "one", patch: { permission: "owner" } };
  const files = { ...VAULT, "Collaboration/records/tasks-db/2026-12/dave--one.jsonl": `${JSON.stringify(written)}\n` }, asked = [];
  let answer;
  const pluginsOf = (api, enabled = []) => ({ plugins: { enabledPlugins: new Set(enabled), plugins: api ? { "orbit-sync": { api: { teamSettings: () => ({ managed: true, maintainers: ["carol"] }), ...api } } } : {}, manifests: {} } });
  const wroteAsMaintainer = (...line) => { asked.push(line); if (answer === "fails") throw new Error("unloading"); return answer; };
  const host = await device(t, "bob", files, pluginsOf({ wroteAsMaintainer }));
  for (const [told, expected] of [[true, "document"], [null, "document"], [false, "may edit"], ["fails", "document"]]) {
    answer = told;
    const before = host.count("orbit-documents:changed");
    host.workspace.trigger("orbit-sync:team-settings");
    assert.deepEqual([verdict(host, "bob"), host.count("orbit-documents:changed") > before], [expected, true], String(told));
  }
  const byCarol = { ...files, "Collaboration/records/tasks-db/2026-12/carol--one.jsonl": `${JSON.stringify({ ...written, eventId: "4f2b8c1e-5a6d-4e7f-9a1b-2c3d4e5f6a7b", actor: "carol", at: "2026-12-02T08:00:00.000Z", patch: { permission: "team" } })}\n` };
  for (const [what, teamSettings, expected] of [["who is a maintainer now", () => ({ managed: true, maintainers: ["carol"] }), "document"], ["whom only the team file names", () => ({ managed: false, maintainers: [] }), "may edit"]]) {
    const wroteAsMaintainer = login => (login === "dave" ? true : null);
    assert.equal(verdict(await device(t, "bob", byCarol, pluginsOf({ teamSettings, wroteAsMaintainer })), "bob"), expected, `an opening of which Orbit Sync cannot tell, by somebody ${what}`);
  }
  const { signsIn } = host.resolveModule("../../orbit-core/collab/document-records");
  assert.deepEqual([...new Set(asked.map(line => line.join()))], [`dave,${signsIn(JSON.stringify(written))[0]}`]);
  for (const [what, options, expected] of [["an earlier build of Orbit Sync", pluginsOf({}), "may edit"], ["no Orbit Sync", pluginsOf(null), "may edit"], ["Orbit Sync still starting", pluginsOf(null, ["orbit-sync"]), "document"]]) {
    assert.equal(verdict(await device(t, "bob", files, options), "bob"), expected, what);
  }
});

test("a repeated property leaves the page's owner in charge in both the editor and the permission dialog", async t => {
  const host = await device(t, "alice", VAULT);
  const { taskStoreOf } = host.resolveModule("../../orbit-core/collab/document-store");
  await taskStoreOf(host.app).saveDocument(PLAN, { permission: "owner" });
  assert.equal(verdict(host, "bob"), "document");
  host.app.metadataCache.getFileCache = () => ({ sections: [{ type: "yaml" }] });
  const damaged = TEXT.replace("Owner:", "tags: one\ntags: two\nOwner:");
  host.vault.files.set(PLAN, damaged);
  host.resolveModule("../../orbit-collab-core/markdown").splitFrontmatter = () => { throw new Error("Duplicate key"); };
  assert.deepEqual([verdict(host, "alice"), verdict(host, "bob")], ["may edit", "document"]);
  const dialog = await save(host, { permission: "participants", editors: ["bob"] });
  assert.equal(dialog.closed, true);
  assert.deepEqual([verdict(host, "bob"), verdict(host, "dave")], ["may edit", "document"]);
  assert.equal(host.vault.files.get(PLAN), damaged);
});

test("a restricted page stays restricted after a Mac moves it into a folder whose name ends in a dot", async t => {
  const alice = await device(t, "alice", VAULT), moved = "Acme Inc./Plan.md";
  await save(alice, { permission: "owner" });
  const { can } = alice.plugin.api.access, policy = alice.plugin.access.docOf(PLAN), docOf = alice.plugin.access.docOf.bind(alice.plugin.access);
  alice.plugin.access.docOf = path => (path === moved ? policy : docOf(path));
  assert.deepEqual(["bob", "alice"].map(actor => can("edit", moved, { actor }).reason), ["document", ""]);
});

test("only the owner or a maintainer changes who may edit a page, whatever the dialog lets through", async t => {
  const bob = await device(t, "bob", VAULT), dialog = await save(bob, { permission: "owner" });
  assert.equal(dialog.closed, false);
  assert.equal(verdict(bob, "dave"), "may edit");
  assert.equal([...bob.vault.files.keys()].some(path => path.includes("tasks-db")), false);
});

test("the page dialog explains when a restriction is only a notice and follows changes to enforcement", async t => {
  const host = await device(t, "alice", { ...VAULT, "Tools/obsidian/access.json": JSON.stringify({ schema: 1, enforce: false, rules: {} }) });
  host.plugin.openDocumentPolicy(new TFile(PLAN));
  const dialog = host.state.modals.at(-1);
  await host.settle();
  const nodes = el => [el, ...el.children.flatMap(nodes)];
  const hint = () => nodes(dialog.form).some(el => !el.hidden && /can still edit the text/.test(el.text));
  const choose = value => {
    const radio = nodes(dialog.form).find(el => el.tag === "input" && el.value === value);
    radio.checked = true;
    radio.handlers.change();
  };
  assert.equal(hint(), false);
  for (const permission of ["owner", "participants"]) {
    choose(permission);
    assert.ok(hint(), permission);
    host.plugin.access.state.enforce = true;
    host.app.workspace.trigger("orbit-access:changed");
    assert.equal(hint(), false);
    host.plugin.access.state.enforce = false;
    host.app.workspace.trigger("orbit-access:changed");
    assert.ok(hint());
    assert.equal(dialog.draft.permission, permission);
    choose("team");
    assert.equal(hint(), false);
  }
  dialog.close();
});

test("the page dialog explains a pending permission check before enabling Save", async t => {
  const host = await createIdentityHost({ login: "bob", files: VAULT });
  t.after(() => host.plugin.unload());
  host.vault.read = async file => host.vault.files.get(file.path);
  await host.plugin.onload();
  await host.plugin.access.ready();
  host.plugin.openDocumentPolicy(new TFile(PLAN));
  await host.settle();
  const dialog = host.state.modals.at(-1);
  assert.match(dialog.errorEl.text, /permissions are still loading/);
  assert.ok(dialog.saveButton.disabled);
  await assert.rejects(dialog.read(), { code: "NOT_READY" });
});

test("until the permissions have been read, a page is closed to everybody whom they could leave out, and says that it is loading", async t => {
  const host = await createIdentityHost({ login: "bob", files: VAULT });
  t.after(() => host.plugin.unload());
  host.app.metadataCache.getFileCache = () => ({ frontmatter: { Owner: "alice" } });
  await host.plugin.onload();
  await host.plugin.access.ready();
  assert.deepEqual([verdict(host, "bob"), verdict(host, "alice")], ["loading", "may edit"]);
  await host.layout();
  await host.clock.advance(1000);
  assert.equal(verdict(host, "bob"), "may edit");
});

for (const enforce of [false, true]) test("a malformed maintainer file only blocks pages whose policy is uncertain and enforced: " + enforce, async t => {
  const owner = await device(t, "alice", VAULT);
  await save(owner, { permission: "owner" });
  const sync = "Tools/obsidian/sync.json", other = "Notes/Other.md";
  const bob = await device(t, "bob", {
    ...Object.fromEntries(owner.vault.files), [other]: TEXT, [sync]: '{"maintainers": ["carol"],}',
    "Tools/obsidian/access.json": JSON.stringify({ schema: 1, enforce, rules: {} }),
  });
  await bob.clock.advance(6000);
  assert.equal(bob.plugin.adminsKnown(), false);
  const access = bob.plugin.api.access;
  assert.equal(access.can("edit", other, { actor: "bob" }).ok, true);
  assert.equal(Boolean(bob.plugin.access.editRefusal(PLAN, { actor: "bob" })), enforce);
  assert.equal(bob.plugin.isAdmin("carol"), false);
  assert.ok(bob.plugin.problems().some(problem => problem.includes(sync)));
  bob.vault.files.set(sync, VAULT[sync]);
  await bob.clock.advance(6000);
  assert.equal(bob.plugin.isAdmin("carol"), true);
  assert.equal(bob.plugin.problems().some(problem => problem.includes(sync)), false);
  assert.equal(verdict(bob, "bob"), "document");
});

test("retrying an editor list applies both members' additions and removals and shows them before saving", async t => {
  const owner = await device(t, "alice", VAULT);
  await save(owner, { permission: "participants", editors: ["eve", "frank"] });
  const mine = await device(t, "carol", Object.fromEntries(owner.vault.files));
  mine.plugin.openDocumentPolicy(new TFile(PLAN));
  const form = mine.state.modals.at(-1);
  await mine.settle();
  form.draft.editors = ["frank", "dave", "grace"];
  await save(owner, { editors: ["eve", "bob", "grace"] });
  for (const [file, text] of owner.vault.files) if (file.includes("/tasks-db/")) await mine.vault.adapter.write(file, text);
  const { taskStoreOf, readDocument } = mine.resolveModule("../../orbit-core/collab/document-store");
  await taskStoreOf(mine.app).reload();
  await form.submit();
  assert.equal(form.closed, false);
  const expected = ["bob", "dave", "grace"];
  assert.deepEqual([...form.draft.editors].sort(), expected);
  await form.submit();
  assert.equal(form.closed, true);
  assert.deepEqual([...readDocument(mine.app, PLAN, { Owner: "alice" }).editors].sort(), expected);
});

for (const [member, changes, incoming] of [
  ["carol", { priority: "high" }, { permission: "owner" }],
  ["bob", { priority: "high" }, { permission: "participants", editors: ["bob"] }],
  ["alice", { permission: "owner" }, { priority: "urgent" }],
]) test("after another device changes a page, retrying saves only what " + member + " edited in the dialog", async t => {
  const mine = await device(t, member, VAULT), owner = await device(t, "alice", VAULT);
  mine.plugin.openDocumentPolicy(new TFile(PLAN));
  const form = mine.state.modals.at(-1);
  await mine.settle();
  Object.assign(form.draft, changes);
  assert.equal((await save(owner, incoming)).closed, true);
  for (const [file, text] of owner.vault.files) if (file.includes("/tasks-db/")) await mine.vault.adapter.write(file, text);
  const { taskStoreOf, readDocument } = mine.resolveModule("../../orbit-core/collab/document-store");
  await taskStoreOf(mine.app).reload();
  await form.submit();
  assert.equal(form.closed, false);
  assert.deepEqual(form.patch(), changes);
  const expected = { editors: [], ...incoming, ...changes };
  assert.deepEqual(form.draft, expected);
  await form.submit();
  assert.equal(form.closed, true);
  const { priority, permission, editors } = readDocument(mine.app, PLAN, { Owner: "alice" });
  assert.deepEqual({ priority, permission, editors }, expected);
  assert.equal(verdict(mine, "dave"), "document");
});

test("when a page changes again before the second try, the third try still saves only what the member edited", async t => {
  const carol = await device(t, "carol", VAULT), owner = await device(t, "alice", VAULT);
  carol.plugin.openDocumentPolicy(new TFile(PLAN));
  const form = carol.state.modals.at(-1), { taskStoreOf, readDocument } = carol.resolveModule("../../orbit-core/collab/document-store");
  await carol.settle();
  form.draft.priority = "high";
  for (const change of [{ permission: "owner" }, { permission: "participants", editors: ["bob"] }]) {
    assert.equal((await save(owner, change)).closed, true);
    for (const [file, text] of owner.vault.files) if (file.includes("/tasks-db/")) await carol.vault.adapter.write(file, text);
    await taskStoreOf(carol.app).reload();
    await form.submit();
    assert.deepEqual([form.closed, form.patch()], [false, { priority: "high" }]);
  }
  await form.submit();
  const { priority, permission, editors } = readDocument(carol.app, PLAN, { Owner: "alice" });
  assert.deepEqual([form.closed, priority, permission, editors], [true, "high", "participants", ["bob"]]);
});
