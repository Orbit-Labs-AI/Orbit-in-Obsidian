"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createIdentityHost } = require("./helpers/identity-host.cjs");

const PLAN = "Notes/Plan.md", TEXT = "---\nOwner: alice\n---\n\nText\n";
const VAULT = {
  "Collaboration/store.json": "{\"schema\":1}\n", "Tools/obsidian/sync.json": JSON.stringify({ maintainers: ["carol"] }),
  "Tools/obsidian/access.json": JSON.stringify({ schema: 1, enforce: true, rules: {} }), [PLAN]: TEXT,
};

async function device(t, login, files, options) {
  const host = await createIdentityHost(t, { login, files, ...options });
  await host.plugin.load();
  await host.layout();
  await host.clock.advance(1000);
  return host;
}
const verdict = (host, actor) => { const { ok, reason } = host.plugin.api.access.can("edit", PLAN, { actor }); return ok ? "may edit" : reason; };
const deliver = (from, to) => {
  for (const [file, text] of Object.entries(from.disk.tree())) if (file.includes("/tasks-db/")) to.disk.outside.write(file, text);
};
async function save(host, change) {
  host.plugin.openDocumentPolicy(host.vault.getFileByPath(PLAN));
  const dialog = host.modal();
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
  assert.equal(alice.disk.text(PLAN), TEXT);
  const files = alice.disk.tree();
  for (const login of ["alice", "bob"]) {
    const later = await device(t, login, files);
    assert.deepEqual([verdict(later, "bob"), verdict(later, "alice"), verdict(later, "carol")], ["document", "may edit", "may edit"], login);
  }
});

const lineBy = (actor, minute, patch, extra = {}) => `${JSON.stringify({ schema: 1, eventId: `00000000-0000-4000-8000-0000000000${10 + minute}`, kind: "doc-meta", op: "update", path: PLAN, at: `2026-11-20T08:${10 + minute}:00.000Z`, seq: 1, actor, device: "one", patch, ...extra })}\n`;
const GIVEN_AWAY = {
  ...VAULT, [PLAN]: TEXT.replace("alice", "bob"),
  "Collaboration/records/tasks-db/2026-11/carol--one.jsonl": lineBy("carol", 0, { permission: "participants" }),
  "Collaboration/records/tasks-db/2026-11/alice--one.jsonl": lineBy("alice", 1, { assignees: ["dave", "erin"] }) + lineBy("alice", 2, {}, { op: "owner", from: "alice", to: "bob" }),
};
async function openPolicy(host) {
  host.plugin.openDocumentPolicy(host.vault.getFileByPath(PLAN));
  await host.settle();
  const dialog = host.modal(), row = dialog.contentEl.querySelector('[data-field="waiting"]');
  return { dialog, row, shown: () => (row.hidden ? "" : row.textContent), press: async name => { [...row.querySelectorAll("button")].find(button => [button.dataset.action, button.getAttribute("aria-label")].includes(name)).click(); await host.settle(); }, save: async () => { await dialog.submit(); await host.settle(); } };
}

test("the new owner of a page sees who was given it before and waits, confirms or removes them, and any other save leaves them waiting", async t => {
  const bob = await device(t, "bob", GIVEN_AWAY), first = await openPolicy(bob);
  for (const word of ["dave", "erin", "Assigned by an earlier owner"]) assert.match(first.shown(), new RegExp(word));
  assert.deepEqual([verdict(bob, "dave"), verdict(bob, "erin")], ["document", "document"]);
  first.dialog.draft.editors = ["frank"];
  await first.save();
  assert.equal(first.dialog.closed, true);
  const second = await openPolicy(bob);
  assert.match(second.shown(), /dave.*erin/);
  await second.press("confirm-dave");
  await second.press("Remove erin");
  assert.match(second.shown(), /dave.*Confirmed/);
  assert.doesNotMatch(second.shown(), /erin/);
  assert.equal(verdict(bob, "dave"), "document", "nothing counts before Save");
  await second.save();
  assert.deepEqual(["dave", "erin", "frank"].map(login => verdict(bob, login)), ["may edit", "document", "may edit"]);
  assert.equal((await openPolicy(bob)).shown(), "");
});

test("a member who waits for the new owner reads it in the page's permission dialog and can confirm nobody", async t => {
  const dave = await device(t, "dave", GIVEN_AWAY), { row, shown } = await openPolicy(dave);
  assert.match(shown(), /dave/);
  assert.equal(row.querySelector("button"), null);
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
  const { signsIn } = host.source("orbit-core/collab/document-records.js");
  assert.deepEqual([...new Set(asked.map(line => line.join()))], [`dave,${signsIn(JSON.stringify(written))[0]}`]);
  for (const [what, options, expected] of [["an earlier build of Orbit Sync", pluginsOf({}), "may edit"], ["no Orbit Sync", pluginsOf(null), "may edit"], ["Orbit Sync still starting", pluginsOf(null, ["orbit-sync"]), "document"]]) {
    assert.equal(verdict(await device(t, "bob", files, options), "bob"), expected, what);
  }
});

test("a repeated property leaves the page's owner in charge in both the editor and the permission dialog", async t => {
  const host = await device(t, "alice", VAULT);
  const { taskStoreOf } = host.source("orbit-core/collab/document-store.js");
  await taskStoreOf(host.app).saveDocument(PLAN, { permission: "owner" });
  assert.equal(verdict(host, "bob"), "document");
  const damaged = TEXT.replace("Owner:", "tags: one\ntags: two\nOwner:");
  await host.vault.modify(host.vault.getFileByPath(PLAN), damaged);
  await host.metadataCache.flush();
  assert.deepEqual([verdict(host, "alice"), verdict(host, "bob")], ["may edit", "document"]);
  const dialog = await save(host, { permission: "participants", editors: ["bob"] });
  assert.equal(dialog.closed, true);
  assert.deepEqual([verdict(host, "bob"), verdict(host, "dave")], ["may edit", "document"]);
  assert.equal(host.disk.text(PLAN), damaged);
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
  assert.equal([...bob.disk.paths()].some(path => path.includes("tasks-db")), false);
});

test("the page dialog explains when a restriction is only a notice and follows changes to enforcement", async t => {
  const host = await device(t, "alice", { ...VAULT, "Tools/obsidian/access.json": JSON.stringify({ schema: 1, enforce: false, rules: {} }) });
  host.plugin.openDocumentPolicy(host.vault.getFileByPath(PLAN));
  const dialog = host.modal();
  await host.settle();
  const hint = () => [...dialog.form.querySelectorAll("*")].some(el => !el.closest("[hidden]") && !el.childElementCount && /can still edit the text/.test(el.textContent));
  const choose = value => {
    const radio = [...dialog.form.querySelectorAll("input")].find(el => el.value === value);
    host.dom.click(radio);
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
  const host = await createIdentityHost(t, { login: "bob", files: VAULT });
  await host.plugin.load();
  await host.plugin.access.ready();
  host.plugin.openDocumentPolicy(host.vault.getFileByPath(PLAN));
  await host.settle();
  const dialog = host.modal();
  assert.match(dialog.errorEl.textContent, /permissions are still loading/);
  assert.ok(dialog.saveButton.disabled);
  await assert.rejects(dialog.read(), { code: "NOT_READY" });
});

test("until the permissions have been read, a page is closed to everybody whom they could leave out, and says that it is loading", async t => {
  const host = await createIdentityHost(t, { login: "bob", files: VAULT });
  await host.plugin.load();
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
    ...owner.disk.tree(), [other]: TEXT, [sync]: '{"maintainers": ["carol"],}',
    "Tools/obsidian/access.json": JSON.stringify({ schema: 1, enforce, rules: {} }),
  });
  await bob.clock.advance(6000);
  assert.equal(bob.plugin.adminsKnown(), false);
  const access = bob.plugin.api.access;
  assert.equal(access.can("edit", other, { actor: "bob" }).ok, true);
  assert.equal(Boolean(bob.plugin.access.editRefusal(PLAN, { actor: "bob" })), enforce);
  assert.equal(bob.plugin.isAdmin("carol"), false);
  assert.ok(bob.plugin.problems().some(problem => problem.includes(sync)));
  bob.disk.outside.write(sync, VAULT[sync]);
  await bob.clock.advance(6000);
  assert.equal(bob.plugin.isAdmin("carol"), true);
  assert.equal(bob.plugin.problems().some(problem => problem.includes(sync)), false);
  assert.equal(verdict(bob, "bob"), "document");
});

test("retrying an editor list applies both members' additions and removals and shows them before saving", async t => {
  const owner = await device(t, "alice", VAULT);
  await save(owner, { permission: "participants", editors: ["eve", "frank"] });
  const mine = await device(t, "carol", owner.disk.tree());
  mine.plugin.openDocumentPolicy(mine.vault.getFileByPath(PLAN));
  const form = mine.modal();
  await mine.settle();
  form.draft.editors = ["frank", "dave", "grace"];
  await save(owner, { editors: ["eve", "bob", "grace"] });
  deliver(owner, mine);
  const { taskStoreOf, readDocument } = mine.source("orbit-core/collab/document-store.js");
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
  mine.plugin.openDocumentPolicy(mine.vault.getFileByPath(PLAN));
  const form = mine.modal();
  await mine.settle();
  Object.assign(form.draft, changes);
  assert.equal((await save(owner, incoming)).closed, true);
  deliver(owner, mine);
  const { taskStoreOf, readDocument } = mine.source("orbit-core/collab/document-store.js");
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
  carol.plugin.openDocumentPolicy(carol.vault.getFileByPath(PLAN));
  const form = carol.modal(), { taskStoreOf, readDocument } = carol.source("orbit-core/collab/document-store.js");
  await carol.settle();
  form.draft.priority = "high";
  for (const change of [{ permission: "owner" }, { permission: "participants", editors: ["bob"] }]) {
    assert.equal((await save(owner, change)).closed, true);
    deliver(owner, carol);
    await taskStoreOf(carol.app).reload();
    await form.submit();
    assert.deepEqual([form.closed, form.patch()], [false, { priority: "high" }]);
  }
  await form.submit();
  const { priority, permission, editors } = readDocument(carol.app, PLAN, { Owner: "alice" });
  assert.deepEqual([form.closed, priority, permission, editors], [true, "high", "participants", ["bob"]]);
});
