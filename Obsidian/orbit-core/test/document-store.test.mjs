import { describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

import { createHistory, createVault, fileOf, FOLDER, lineOf, openDevice, renamePage, turns } from "./helpers/document-host.mjs";

const require = createRequire(import.meta.url);
const { readDocument, taskStoreOf } = require("../collab/document-store.js");
const { foldDocuments } = require("../collab/document-records.js");
const { canEdit } = require("../collab/permissions.js");

const PLAN = "Notes/Plan.md", MOVED = "Notes/Plan 2027.md";
const byAlice = () => ({ [PLAN]: { Owner: "alice" } });
const ready = async device => { await taskStoreOf(device.app).whenReady(); await turns(); return device; };
const save = (device, path, patch, options) => taskStoreOf(device.app).saveDocument(path, patch, options);
const permissionOn = (device, path = PLAN) => readDocument(device.app, path).permission;
const ago = minutes => new Date(Date.now() - minutes * 60000).toISOString();
const refusedAs = code => error => error.code === code;
const failing = code => { throw Object.assign(new Error(code), { code }); };
const holdOn = (vault, wanted) => {
  const gate = Promise.withResolvers();
  vault.hooks.before = (op, path) => (op === wanted || path === wanted ? gate.promise : undefined);
  return () => { vault.hooks.before = null; gate.resolve(); };
};

async function withTimers(run) {
  mock.timers.enable({ apis: ["setTimeout"] });
  try { await run(async ms => { mock.timers.tick(ms); await turns(); }); } finally { mock.timers.reset(); }
}

describe("a page's permission, editors and other facts in the shared records", () => {
  it("a permission that the owner sets holds after a restart and on every other device", async () => {
    const vault = createVault({ pages: byAlice() });
    const alice = await ready(openDevice(vault, "alice"));
    assert.equal(permissionOn(alice), "team");
    const saved = await save(alice, PLAN, { permission: "participants", editors: ["carol"], priority: "high" });
    assert.deepEqual([saved.state, saved.permission, saved.editors, saved.priority], ["ready", "participants", ["carol"], "high"]);
    for (const login of ["alice", "bob"]) {
      const device = await ready(openDevice(vault, login)), page = readDocument(device.app, PLAN);
      assert.deepEqual([page.permission, page.editors, page.priority, page.revision], ["participants", ["carol"], "high", saved.revision]);
      await device.close();
    }
    await alice.close();
  });

  it("until the records have been read once, a page answers as restricted to its owner", async () => {
    const vault = createVault({ pages: byAlice() });
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    vault.hooks.before = op => (op === "list" ? gate : undefined);
    const bob = openDevice(vault, "bob"), early = readDocument(bob.app, PLAN);
    assert.deepEqual([early.state, early.permission, early.owner], ["loading", "owner", "alice"]);
    release();
    await ready(bob);
    assert.deepEqual([readDocument(bob.app, PLAN).state, permissionOn(bob)], ["ready", "team"]);
    await bob.close();
  });

  it("after one complete read a later failure keeps the last answer, and the store reads again until it can", () => withTimers(async pass => {
    const vault = createVault({ pages: byAlice(), files: { [fileOf("alice")]: lineOf("alice", PLAN, { permission: "owner" }, { at: ago(9) }) } });
    const bob = await ready(openDevice(vault, "bob"));
    assert.equal(permissionOn(bob), "owner");
    vault.put(fileOf("alice"), vault.texts.get(fileOf("alice")) + lineOf("alice", PLAN, { permission: "team" }));
    vault.hooks.before = op => { if (op === "read") throw Object.assign(new Error("EBUSY"), { code: "EBUSY" }); };
    bob.emit("modify", { path: fileOf("alice") });
    await pass(50);
    assert.deepEqual([readDocument(bob.app, PLAN).state, permissionOn(bob)], ["ready", "owner"]);
    assert.match(taskStoreOf(bob.app).problem, /could not be read again/);
    await pass(2000);
    await pass(10000);
    assert.equal(bob.warnings.filter(warning => warning.event === "documents.read-failed").length, 1);
    vault.hooks.before = null;
    await pass(60000);
    assert.deepEqual([permissionOn(bob), taskStoreOf(bob.app).problem], ["team", ""]);
    await bob.close();
  }));

  it("extra requests while a retry is pending do not skip the next retry of a permission read", () => withTimers(async pass => {
    const vault = createVault({ pages: byAlice(), files: { [fileOf("alice")]: lineOf("alice", PLAN, { permission: "owner" }) } });
    vault.hooks.before = op => { if (op === "read") failing("EBUSY"); };
    const bob = openDevice(vault, "bob");
    await turns();
    await assert.rejects(save(bob, PLAN, { priority: "high" }), refusedAs("NOT_READY"));
    await pass(2000);
    vault.hooks.before = null;
    await pass(9999);
    assert.equal(taskStoreOf(bob.app).state, "loading");
    await pass(1);
    assert.equal(taskStoreOf(bob.app).state, "ready");
    await bob.close();
  }));

  it("a store that could never be read stays loading and is read again after 2, 10 and 60 seconds", () => withTimers(async pass => {
    const vault = createVault({ pages: byAlice(), files: { [fileOf("alice")]: lineOf("alice", PLAN, { permission: "owner" }) } });
    vault.hooks.before = op => { if (op === "read") throw Object.assign(new Error("EIO"), { code: "EIO" }); };
    const bob = openDevice(vault, "bob");
    await turns();
    assert.equal(readDocument(bob.app, "Notes/Other.md").state, "loading");
    await assert.rejects(save(bob, "Notes/Other.md", { priority: "high" }), refusedAs("NOT_READY"));
    vault.hooks.before = null;
    await pass(2000);
    await pass(10000);
    assert.deepEqual([readDocument(bob.app, "Notes/Other.md").state, permissionOn(bob)], ["ready", "owner"]);
    await bob.close();
  }));

  it("a pull shows as a whole or not at all: not while its files are being read, and not when one of them cannot be read", async () => {
    const vault = createVault({ pages: byAlice(), files: { [fileOf("alice")]: lineOf("alice", PLAN, { permission: "owner" }, { at: ago(9) }) } });
    const bob = await ready(openDevice(vault, "bob", { admins: ["carol"] })), store = taskStoreOf(bob.app);
    vault.put(fileOf("alice"), vault.texts.get(fileOf("alice")) + lineOf("alice", PLAN, { permission: "team" }, { at: ago(5) }));
    vault.put(fileOf("carol"), lineOf("carol", PLAN, { permission: "owner" }, { at: ago(4) }));
    const release = holdOn(vault, fileOf("carol")), reading = store.reload();
    await turns();
    assert.equal(permissionOn(bob), "owner", "while the second file is being read");
    release();
    await reading;
    assert.equal(permissionOn(bob), "owner");
    vault.put(fileOf("alice"), vault.texts.get(fileOf("alice")) + lineOf("alice", PLAN, { permission: "team" }, { at: ago(3) }));
    vault.put(fileOf("carol"), vault.texts.get(fileOf("carol")) + lineOf("carol", PLAN, { permission: "participants" }, { at: ago(2) }));
    vault.hooks.before = (op, path) => { if (op === "read" && path === fileOf("carol")) failing("EBUSY"); };
    await store.reload();
    assert.equal(permissionOn(bob), "owner", "the second file cannot be read");
    vault.hooks.before = null;
    await store.reload();
    assert.equal(permissionOn(bob), "participants");
    await bob.close();
  });

  it("nothing is read and every page answers as loading until it is certain where the records are", async () => {
    const vault = createVault({ pages: byAlice(), files: { [fileOf("alice")]: lineOf("alice", PLAN, { permission: "owner" }) } });
    let folder = "";
    const looked = [];
    vault.hooks.before = (op, path) => { looked.push(path); };
    const bob = openDevice(vault, "bob", { folder: () => folder });
    bob.emit("modify", { path: fileOf("alice") });
    await new Promise(resolve => setTimeout(resolve, 60));
    await turns();
    assert.deepEqual([readDocument(bob.app, "Notes/Other.md").state, looked], ["loading", []]);
    await assert.rejects(save(bob, "Notes/Other.md", { priority: "low" }), refusedAs("NOT_READY"));
    folder = FOLDER;
    bob.emit("orbit-store:changed");
    await ready(bob);
    assert.deepEqual([permissionOn(bob), bob.told], ["owner", [null]]);
    await bob.close();
  });

  it("the host hears once what is wrong while the records cannot be read, and once that it is over", () => withTimers(async pass => {
    const vault = createVault({ pages: byAlice() }), heard = [];
    vault.hooks.before = op => { if (op === "list") failing("EIO"); };
    const bob = openDevice(vault, "bob", { onProblem: text => heard.push(text) });
    await turns();
    await pass(2000);
    assert.equal(heard.length, 1);
    assert.match(heard[0], /could not be read yet, so notes that you are not in charge of stay read-only/);
    vault.hooks.before = null;
    await pass(10000);
    assert.deepEqual(heard.slice(1), [""]);
    vault.hooks.before = op => { if (op === "list") failing("EIO"); };
    await taskStoreOf(bob.app).reload();
    assert.match(heard[2], /keeps the last known ones/);
    await bob.close();
  }));

  it("a damaged line is skipped and reported once, and every other line counts", async () => {
    const vault = createVault({ pages: byAlice(), files: { [fileOf("alice")]: `{"schema":1,"kind":"doc-meta"\n${lineOf("alice", PLAN, { permission: "owner" })}` } });
    const bob = await ready(openDevice(vault, "bob"));
    assert.equal(permissionOn(bob), "owner");
    await taskStoreOf(bob.app).reload();
    vault.put(fileOf("alice"), vault.texts.get(fileOf("alice")) + lineOf("alice", PLAN, { priority: "low" }));
    await taskStoreOf(bob.app).reload();
    assert.deepEqual(bob.warnings, [{ event: "documents.lines-skipped", path: fileOf("alice"), damaged: 1, foreign: 0 }]);
    await bob.close();
  });

  it("while the admins or a page's owner are not known yet, a restricted page answers as loading", async () => {
    let known = false;
    const vault = createVault({ pages: byAlice(), files: { [fileOf("carol")]: lineOf("carol", PLAN, { permission: "owner" }) } });
    const bob = openDevice(vault, "bob", { admins: ["carol"], adminsKnown: () => known });
    await turns();
    assert.equal(readDocument(bob.app, PLAN).state, "loading");
    assert.equal(readDocument(bob.app, "Notes/Other.md").state, "loading");
    known = true;
    bob.emit("orbit-identity:changed");
    assert.deepEqual([readDocument(bob.app, PLAN).state, permissionOn(bob), bob.told], ["ready", "owner", [null]]);
    vault.notes.delete(PLAN);
    assert.deepEqual([readDocument(bob.app, PLAN).state, readDocument(bob.app, "Notes/Other.md").state], ["loading", "ready"]);
    await bob.close();
  });

  it("an unreadable properties block keeps the last owner and restrictions, a page without properties does not", async t => {
    const vault = createVault({ pages: byAlice(), files: { [fileOf("alice")]: lineOf("alice", PLAN, { permission: "owner" }) } });
    const bob = await ready(openDevice(vault, "bob"));
    t.after(() => bob.close());
    const page = () => readDocument(bob.app, PLAN);
    assert.equal(page().owner, "alice");
    bob.app.metadataCache.getFileCache = () => ({ sections: [{ type: "yaml" }, { type: "paragraph" }] });
    assert.deepEqual([page().state, canEdit(page(), "alice"), canEdit(page(), "bob")], ["ready", true, false]);
    bob.app.metadataCache.getFileCache = () => ({ sections: [{ type: "paragraph" }] });
    assert.deepEqual([page().owner, page().permission], ["", "team"]);
  });

  it("a repeated property on first open does not give away the page, and the owner and chosen editors can still work", async t => {
    const vault = createVault({ pages: byAlice(), files: { [fileOf("alice")]: lineOf("alice", PLAN, { permission: "participants", editors: ["carol"] }) } });
    const alice = await ready(openDevice(vault, "alice"));
    t.after(() => alice.close());
    let reads = 0;
    alice.app.metadataCache.getFileCache = () => ({ sections: [{ type: "yaml" }] });
    alice.app.vault.read = async () => { reads++; return "---\nOwner: alice # hers\ntags: [plan]\ntags: [plan]\n---\nText\n"; };
    const page = () => readDocument(alice.app, PLAN);
    assert.equal(canEdit(page(), "bob"), false);
    assert.equal(page().state, "ready");
    await turns();
    assert.deepEqual([page().owner, page().permission, canEdit(page(), "bob"), canEdit(page(), "carol")], ["alice", "participants", false, true]);
    assert.ok(alice.told.some(paths => paths?.includes(PLAN)));
    await save(alice, PLAN, { permission: "owner" });
    assert.deepEqual([page().permission, reads], ["owner", 1]);
    alice.app.metadataCache.getFileCache = () => ({ frontmatter: { Owner: "bob" } });
    assert.deepEqual([page().owner, page().permission], ["bob", "team"]);
  });

  it("cache changes supply the current owner even when other properties are broken and the first read is still pending", async t => {
    const vault = createVault({ pages: byAlice(), files: { [fileOf("alice")]: lineOf("alice", PLAN, { permission: "owner" }) } });
    const alice = await ready(openDevice(vault, "alice")), gate = Promise.withResolvers();
    t.after(() => alice.close());
    const cache = { sections: [{ type: "yaml" }] }, page = () => readDocument(alice.app, PLAN);
    alice.app.metadataCache.getFileCache = () => cache;
    alice.app.vault.read = () => gate.promise;
    assert.equal(page().permission, "owner");
    const update = fields => alice.emit("changed", { path: PLAN }, "---\n" + fields + "\ntags: a\ntags: b\n---\n", cache);
    update("Owner: alice");
    assert.ok(alice.told.some(paths => paths?.includes(PLAN)));
    assert.deepEqual([page().owner, page().permission], ["alice", "owner"]);
    update("Owner: bob");
    gate.resolve("---\nOwner: alice\n---\n");
    await turns();
    assert.deepEqual([page().owner, page().permission], ["bob", "team"]);
  });

  it("a late read of a damaged header cannot give the previous owner rights on a replacement page", async t => {
    const vault = createVault({ pages: byAlice(), files: { [fileOf("alice")]: lineOf("alice", PLAN, { permission: "owner" }) } });
    const alice = await ready(openDevice(vault, "alice")), gate = Promise.withResolvers();
    t.after(() => alice.close());
    alice.app.metadataCache.getFileCache = () => ({ sections: [{ type: "yaml" }] });
    alice.app.vault.read = () => gate.promise;
    const page = () => readDocument(alice.app, PLAN);
    assert.equal(page().permission, "owner");
    alice.emit("delete", { path: PLAN });
    alice.emit("create", { path: PLAN });
    alice.app.vault.read = async () => "---\nOwner: bob\ntags: a\ntags: b\n---\n";
    page();
    await turns();
    gate.resolve("---\nOwner: alice\ntags: a\ntags: a\n---\n");
    await turns();
    assert.deepEqual([page().owner, page().permission], ["bob", "team"]);
  });

  it("after the maintainer file fails, pages without a policy are available but policy writes still wait", async t => {
    const vault = createVault({ pages: byAlice() });
    const alice = await ready(openDevice(vault, "alice", { adminsKnown: () => false, adminsUnavailable: () => true }));
    t.after(() => alice.close());
    assert.equal(readDocument(alice.app, PLAN).state, "ready");
    await assert.rejects(save(alice, PLAN, { permission: "owner" }), refusedAs("NOT_READY"));
    vault.put(fileOf("carol"), lineOf("carol", PLAN, { permission: "owner" }));
    await taskStoreOf(alice.app).reload();
    assert.equal(readDocument(alice.app, PLAN).waitingForAdmins, true);
    assert.deepEqual(alice.told, [null, null]);
  });

  it("without Identity a page's own properties count, and while Identity is loading every page is restricted", () => {
    const vault = createVault({ pages: { [PLAN]: { Owner: "alice", orbit_permission: "participants", orbit_editors: ["bob"] } } });
    const appWith = plugins => ({ plugins, vault: { getAbstractFileByPath: path => ({ path }) }, metadataCache: { getFileCache: file => ({ frontmatter: vault.notes.get(file.path) }) } });
    const enabledPlugins = new Set(["orbit-identity"]);
    const absent = readDocument(appWith({ enabledPlugins: new Set(), plugins: {} }), PLAN);
    assert.deepEqual([absent.state, absent.permission, absent.editors], ["absent", "participants", ["bob"]]);
    const loading = readDocument(appWith({ enabledPlugins, plugins: {} }), PLAN);
    assert.deepEqual([loading.state, loading.permission, loading.editors], ["loading", "owner", []]);
    assert.equal(readDocument(appWith({ enabledPlugins, plugins: { "orbit-identity": { api: {} } } }), PLAN).state, "absent", "an Identity of an older build has no such store");
  });
});

describe("whose lines count", () => {
  it("permission and editors count only from the page's owner or an admin, and a line in another member's name counts for nothing", async () => {
    const vault = createVault({ pages: byAlice(), files: {
      [fileOf("alice")]: lineOf("alice", PLAN, { permission: "owner" }, { at: ago(9) }),
      [fileOf("bob")]: lineOf("bob", PLAN, { permission: "team", editors: ["bob"], priority: "urgent" }, { at: ago(5) }) + lineOf("bob", PLAN, { permission: "team" }, { at: ago(4), actor: "alice" }),
    } });
    const bob = await ready(openDevice(vault, "bob")), page = readDocument(bob.app, PLAN);
    assert.deepEqual([page.permission, page.editors, page.priority], ["owner", [], "urgent"]);
    vault.put(fileOf("carol"), lineOf("carol", PLAN, { permission: "participants" }, { at: ago(1) }));
    const other = await ready(openDevice(vault, "bob", { admins: ["carol"] }));
    assert.equal(permissionOn(other), "participants");
    await bob.close();
    await other.close();
  });

  it("a page keeps its restriction when it is handed to another owner, and the former owner can no longer change it", async () => {
    const vault = createVault({ pages: byAlice() });
    const alice = await ready(openDevice(vault, "alice"));
    await save(alice, PLAN, { permission: "owner" });
    assert.equal(await taskStoreOf(alice.app).ownerChanged(PLAN, "alice", "bob"), true);
    vault.notes.set(PLAN, { Owner: "bob" });
    vault.put(fileOf("alice"), vault.texts.get(fileOf("alice")) + lineOf("alice", PLAN, { permission: "team" }, { at: new Date(Date.now() + 60000).toISOString() }));
    const bob = await ready(openDevice(vault, "bob"));
    assert.equal(permissionOn(bob), "owner");
    await assert.rejects(taskStoreOf(alice.app).ownerChanged(PLAN, "bob", "alice"), refusedAs("FORBIDDEN"));
    vault.notes.set(PLAN, { Owner: "carol" });
    assert.equal(permissionOn(bob), "team", "an owner who was never handed the page starts anew");
    await alice.close();
    await bob.close();
  });

  it("a member whom a page leaves out does not get in by assigning themselves, neither here nor by a line of their own", async () => {
    const vault = createVault({ pages: byAlice() });
    const alice = await ready(openDevice(vault, "alice")), bob = await ready(openDevice(vault, "bob"));
    await save(alice, PLAN, { permission: "participants", editors: ["carol"] });
    for (const patch of [{ assignees: ["bob"] }, { priority: "low" }]) await assert.rejects(save(bob, PLAN, patch), refusedAs("FORBIDDEN"));
    vault.put(fileOf("bob"), lineOf("bob", PLAN, { assignees: ["bob"] }, { at: new Date(Date.now() + 1000).toISOString() }));
    await taskStoreOf(bob.app).reload();
    assert.deepEqual([canEdit(readDocument(bob.app, PLAN), "bob"), readDocument(bob.app, PLAN).assignees], [false, []]);
    assert.deepEqual(foldDocuments(vault.texts).read(PLAN, "alice").assignees, []);
    await alice.close();
    await bob.close();
  });

  it("an assignee may edit the page when they were assigned by somebody who may, or while everybody could", async () => {
    const vault = createVault({ pages: byAlice() });
    const alice = await ready(openDevice(vault, "alice")), bob = await ready(openDevice(vault, "bob")), carol = await ready(openDevice(vault, "carol"));
    await save(bob, PLAN, { assignees: ["bob"] });
    await save(alice, PLAN, { permission: "participants", editors: ["carol"] });
    await taskStoreOf(bob.app).reload();
    assert.equal(canEdit(readDocument(bob.app, PLAN), "bob"), true);
    await save(carol, PLAN, { assignees: ["bob", "dave"] });
    assert.deepEqual(["bob", "carol", "dave", "erin"].map(login => canEdit(readDocument(carol.app, PLAN), login)), [true, true, true, false]);
    for (const device of [alice, bob, carol]) await device.close();
  });

  it("naming oneself a former owner opens nothing: what a former owner had set only ever narrows what the owner and the admins say", async () => {
    const vault = createVault({ pages: byAlice() });
    const alice = await ready(openDevice(vault, "alice")), bob = await ready(openDevice(vault, "bob"));
    await save(alice, PLAN, { permission: "participants", editors: ["carol"] });
    await assert.rejects(taskStoreOf(bob.app).ownerChanged(PLAN, "bob", "alice"), refusedAs("CONFLICT"));
    const forged = [lineOf("bob", PLAN, { permission: "team" }), lineOf("bob", PLAN, { permission: "participants", editors: ["carol", "bob"] })];
    for (const claim of forged) {
      vault.put(fileOf("bob"), claim + lineOf("bob", PLAN, {}, { op: "owner", from: "bob", to: "alice", at: new Date(Date.now() + 1000).toISOString() }));
      await taskStoreOf(bob.app).reload();
      assert.deepEqual([permissionOn(bob), readDocument(bob.app, PLAN).editors], ["participants", ["carol"]]);
      assert.deepEqual(foldDocuments(vault.texts).read(PLAN, "alice").editors, ["carol"]);
    }
    await alice.close();
    await bob.close();
  });

  it("the new owner of a restricted page may open it, and a page handed back keeps the last restriction", async () => {
    const vault = createVault({ pages: byAlice() }), owned = login => vault.notes.set(PLAN, { Owner: login });
    const alice = await ready(openDevice(vault, "alice")), bob = await ready(openDevice(vault, "bob"));
    const handOver = async (device, from, to) => { assert.equal(await taskStoreOf(device.app).ownerChanged(PLAN, from, to), true); owned(to); };
    await save(alice, PLAN, { permission: "participants", editors: ["carol"] });
    await handOver(alice, "alice", "bob");
    await save(bob, PLAN, { editors: ["carol", "dave"] });
    assert.deepEqual([permissionOn(bob), readDocument(bob.app, PLAN).editors], ["participants", ["carol", "dave"]]);
    await save(bob, PLAN, { permission: "team" });
    assert.equal(permissionOn(bob), "team");
    await save(bob, PLAN, { permission: "owner" });
    await handOver(bob, "bob", "alice");
    await taskStoreOf(alice.app).reload();
    assert.equal(permissionOn(alice), "owner");
    await alice.close();
    await bob.close();
  });

  it("the committed text of the records answers without an app, for the check at commit time", () => {
    const files = new Map([[fileOf("alice"), lineOf("alice", PLAN, { permission: "owner" })], [fileOf("bob"), lineOf("bob", PLAN, { permission: "team" }) + "{\n"]]);
    const committed = foldDocuments(files);
    assert.deepEqual([committed.read(PLAN, "alice").permission, committed.read(PLAN, { owner: "bob" }).permission, committed.damaged], ["owner", "team", 1]);
  });
});

describe("a page's record follows the page", () => {
  it("through a rename in Obsidian, also on a device that gets it by a pull and after the next start", async () => {
    const vault = createVault({ pages: byAlice() });
    const alice = await ready(openDevice(vault, "alice"));
    await save(alice, PLAN, { permission: "owner", documentId: "44444444-4444-4444-8444-444444444444" });
    alice.told.length = 0;
    renamePage(vault, alice, PLAN, MOVED);
    assert.equal(permissionOn(alice, MOVED), "owner", "at once, before the line is on disk");
    await turns();
    assert.deepEqual([...new Set(alice.told.flat())], [PLAN, MOVED]);
    for (const login of ["alice", "bob"]) {
      const device = await ready(openDevice(vault, login)), page = readDocument(device.app, MOVED);
      assert.deepEqual([page.permission, page.documentId], ["owner", "44444444-4444-4444-8444-444444444444"]);
      await device.close();
    }
    await alice.close();
  });

  it("the restriction never leaves a page while its rename is being written, and a second rename in that moment is written too", async () => {
    const vault = createVault({ pages: byAlice() }), LATER = "Notes/Plan 2028.md";
    const alice = await ready(openDevice(vault, "alice"));
    await save(alice, PLAN, { permission: "owner" });
    const release = holdOn(vault, "append");
    renamePage(vault, alice, PLAN, MOVED);
    await turns();
    assert.equal(permissionOn(alice, MOVED), "owner", "while the line is being written");
    renamePage(vault, alice, MOVED, LATER);
    release();
    await turns();
    assert.deepEqual(vault.lines().map(line => [line.op, line.path]), [["update", PLAN], ["move", MOVED], ["move", LATER]]);
    const bob = await ready(openDevice(vault, "bob"));
    assert.deepEqual([permissionOn(alice, LATER), permissionOn(bob, LATER)], ["owner", "owner"]);
    await alice.close();
    await bob.close();
  });

  it("a page that is renamed while its first restriction is being written takes the restriction along", async () => {
    const vault = createVault({ pages: byAlice() });
    const alice = await ready(openDevice(vault, "alice")), release = holdOn(vault, "append"), saved = save(alice, PLAN, { permission: "owner" });
    await turns();
    renamePage(vault, alice, PLAN, MOVED);
    release();
    await saved;
    await turns();
    const bob = await ready(openDevice(vault, "bob"));
    assert.deepEqual([permissionOn(alice, MOVED), permissionOn(bob, MOVED)], ["owner", "owner"]);
    await alice.close();
    await bob.close();
  });

  it("through a rename outside Obsidian, once the index of moves has loaded, and without writing anything before that", async () => {
    const vault = createVault({ pages: { [MOVED]: { Owner: "alice" } }, files: { [fileOf("alice")]: lineOf("alice", PLAN, { permission: "owner" }, { at: ago(9) }) } });
    const history = createHistory(), before = vault.texts.get(fileOf("alice"));
    history.rename(PLAN, MOVED, { at: ago(5) });
    const bob = await ready(openDevice(vault, "bob", { history, indexed: false }));
    assert.equal(permissionOn(bob, MOVED), "team");
    await bob.index.start();
    assert.deepEqual([permissionOn(bob, MOVED), bob.told.at(-1)], ["owner", [PLAN, MOVED]]);
    assert.equal(vault.texts.get(fileOf("alice")), before);
    await bob.close();
  });

  it("only when the page has really arrived: while a rename is held back, the page at its old path stays restricted", async () => {
    const vault = createVault({ pages: byAlice(), files: { [fileOf("alice")]: lineOf("alice", PLAN, { permission: "owner" }, { at: ago(9) }) } });
    vault.put(fileOf("alice"), vault.texts.get(fileOf("alice")) + lineOf("alice", MOVED, {}, { op: "move", from: PLAN, at: ago(2), doc: require("../collab/document-records.js").documentIdFor(PLAN) }));
    const bob = await ready(openDevice(vault, "bob"));
    assert.equal(permissionOn(bob, PLAN), "owner");
    vault.notes.set(MOVED, vault.notes.get(PLAN));
    vault.notes.delete(PLAN);
    bob.emit("delete", { path: PLAN });
    bob.emit("create", { path: MOVED });
    assert.equal(permissionOn(bob, MOVED), "owner");
    await bob.close();
  });

  it("and not a new page that takes the old path after a rename or a deletion", async () => {
    const vault = createVault({ pages: byAlice() });
    const alice = await ready(openDevice(vault, "alice")), store = taskStoreOf(alice.app);
    await save(alice, PLAN, { permission: "owner", documentId: "44444444-4444-4444-8444-444444444444" });
    renamePage(vault, alice, PLAN, MOVED);
    vault.notes.set(PLAN, { Owner: "alice" });
    assert.deepEqual([permissionOn(alice, PLAN), readDocument(alice.app, PLAN).documentId], ["team", ""]);
    await save(alice, PLAN, { priority: "low" });
    assert.deepEqual([readDocument(alice.app, MOVED).priority, permissionOn(alice, MOVED)], ["none", "owner"]);
    assert.equal(await store.documentRemoved(MOVED), true);
    assert.equal(await store.documentRemoved(MOVED), false, "one line for one deletion, whoever learns of it");
    assert.deepEqual([permissionOn(alice, MOVED), readDocument(alice.app, MOVED).documentId], ["team", ""]);
    await alice.close();
  });

  it("back from a deletion, with its document ID, once the page is recognized", async () => {
    const vault = createVault({ pages: byAlice() });
    const alice = await ready(openDevice(vault, "alice")), store = taskStoreOf(alice.app);
    await save(alice, PLAN, { permission: "owner", documentId: "44444444-4444-4444-8444-444444444444" });
    await store.documentRemoved(PLAN);
    assert.equal(store.removedDocument(PLAN).documentId, "44444444-4444-4444-8444-444444444444");
    assert.equal(await store.documentReturned(PLAN), true);
    const bob = await ready(openDevice(vault, "bob"));
    assert.deepEqual([permissionOn(bob), readDocument(bob.app, PLAN).documentId], ["owner", "44444444-4444-4444-8444-444444444444"]);
    await alice.close();
    await bob.close();
  });
});

describe("writing the records", () => {
  it("writes at the same moment are all on disk, also the first ones of a month", async () => {
    const paths = Array.from({ length: 12 }, (_, index) => `Notes/${index}.md`);
    const vault = createVault({ pages: Object.fromEntries(paths.map(path => [path, { Owner: "alice" }])) });
    const alice = await ready(openDevice(vault, "alice"));
    await Promise.all(paths.map(path => save(alice, path, { permission: "owner" })));
    const bob = await ready(openDevice(vault, "bob"));
    assert.deepEqual(paths.filter(path => permissionOn(bob, path) !== "owner"), []);
    await alice.close();
    await bob.close();
  });

  it("a write after a line that a crash cut short can be read", async () => {
    const vault = createVault({ pages: byAlice(), files: { [fileOf("alice")]: lineOf("alice", "Notes/Old.md", { priority: "low" }) + '{"schema":1,"eventId":"cut' } });
    const alice = await ready(openDevice(vault, "alice"));
    await save(alice, PLAN, { permission: "owner" });
    const bob = await ready(openDevice(vault, "bob"));
    assert.deepEqual([permissionOn(bob), readDocument(bob.app, "Notes/Old.md").priority], ["owner", "low"]);
    await alice.close();
    await bob.close();
  });

  it("lines that something else appended to the same file count before and after an own write", async () => {
    const vault = createVault({ pages: byAlice() }), file = fileOf("alice");
    const alice = await ready(openDevice(vault, "alice"));
    await save(alice, PLAN, { priority: "low" });
    vault.put(file, vault.texts.get(file) + lineOf("alice", "Notes/Other.md", { priority: "high" }));
    await save(alice, PLAN, { priority: "medium" });
    assert.equal(readDocument(alice.app, "Notes/Other.md").priority, "high");
    vault.hooks.before = (op, path) => { if (op === "append") { vault.hooks.before = null; vault.put(path, vault.texts.get(path) + lineOf("alice", "Notes/Third.md", { priority: "high" })); } };
    await save(alice, PLAN, { priority: "none" });
    await taskStoreOf(alice.app).reload();
    assert.equal(readDocument(alice.app, "Notes/Third.md").priority, "high");
    await alice.close();
  });

  it("a change replaces the value that its author saw, also from a device whose clock is behind and after a line from the far future", async () => {
    for (const ahead of [5 * 60000, 40 * 864e5]) {
      const vault = createVault({ pages: byAlice(), files: { [fileOf("carol")]: lineOf("carol", PLAN, { permission: "team", priority: "low" }, { at: new Date(Date.now() + ahead).toISOString() }) } });
      const alice = await ready(openDevice(vault, "alice", { admins: ["carol"] }));
      const saved = await save(alice, PLAN, { permission: "owner", priority: "high" });
      assert.deepEqual([saved.permission, saved.priority], ["owner", "high"]);
      const bob = await ready(openDevice(vault, "bob", { admins: ["carol"] }));
      assert.deepEqual([permissionOn(bob), readDocument(bob.app, PLAN).priority], ["owner", "high"]);
      await alice.close();
      await bob.close();
    }
  });

  it("a write is refused, and nothing is written, for rights by someone who may not change them, an outdated revision, an unknown field or value, and a missing identity", async () => {
    const vault = createVault({ pages: byAlice() });
    const alice = await ready(openDevice(vault, "alice")), bob = await ready(openDevice(vault, "bob"));
    const seen = readDocument(bob.app, PLAN).revision;
    await save(alice, PLAN, { priority: "high" });
    const lines = vault.lines().length;
    await assert.rejects(save(bob, PLAN, { permission: "owner" }), refusedAs("FORBIDDEN"));
    await assert.rejects(save(bob, PLAN, { editors: ["bob"] }), refusedAs("FORBIDDEN"));
    await assert.rejects(save(bob, PLAN, { priority: "low" }, { revision: seen }), refusedAs("CONFLICT"));
    for (const patch of [{ constructor: "x" }, { owner: "bob" }, { priority: "soon" }, { editors: ["Not A Login"] }, { documentId: "x" }, {}]) await assert.rejects(save(bob, PLAN, patch), refusedAs("INVALID_ARGUMENT"));
    bob.actor = null;
    await assert.rejects(save(bob, PLAN, { priority: "low" }), refusedAs("NOT_READY"));
    assert.equal(vault.lines().length, lines);
    await alice.close();
    await bob.close();
  });

  it("a change is written in the name of the account that asked for it, or not at all", async () => {
    const vault = createVault({ pages: byAlice() });
    const alice = await ready(openDevice(vault, "alice"));
    await save(alice, PLAN, { permission: "owner" });
    vault.hooks.before = op => { if (op === "list") alice.actor = "bob"; };
    await assert.rejects(save(alice, PLAN, { permission: "team" }), refusedAs("CONFLICT"));
    assert.deepEqual(vault.lines().map(line => line.actor), ["alice"]);
    await alice.close();
  });

  for (const operation of ["save", "handover"]) it("a " + operation + " is refused when the account switches during the rename check", async t => {
    const vault = createVault({ pages: byAlice() });
    const alice = await ready(openDevice(vault, "alice", { admins: ["carol"] }));
    t.after(() => alice.close());
    await save(alice, PLAN, { permission: "owner" });
    const head = alice.git.head;
    alice.git.head = async () => { alice.actor = "carol"; return head(); };
    const pending = operation === "save" ? save(alice, PLAN, { permission: "team" }) : taskStoreOf(alice.app).ownerChanged(PLAN, "alice", "bob");
    await assert.rejects(pending, refusedAs("CONFLICT"));
    assert.deepEqual(vault.lines().map(line => line.actor), ["alice"]);
  });

  for (const when of ["before the event is handled", "before a busy disk recovers"]) it("a rename keeps its author when the account switches " + when, async t => {
    const vault = createVault({ pages: byAlice() }), alice = await ready(openDevice(vault, "alice"));
    t.after(() => alice.close());
    await save(alice, PLAN, { permission: "owner" });
    vault.hooks.before = op => { if (op === "append") failing("EBUSY"); };
    renamePage(vault, alice, PLAN, MOVED);
    if (when === "before a busy disk recovers") await turns();
    alice.actor = "bob";
    await turns();
    assert.equal(vault.lines().length, 1);
    vault.hooks.before = null;
    await taskStoreOf(alice.app).reload();
    assert.deepEqual(vault.lines().map(line => [line.op, line.actor]), [["update", "alice"], ["move", "alice"]]);
  });

  it("a change of a page that has moved away or gone before it is written is refused, so that no restriction stays behind", async () => {
    const vault = createVault({ pages: byAlice() });
    const alice = await ready(openDevice(vault, "alice")), release = holdOn(vault, "list"), saved = save(alice, PLAN, { permission: "owner" }, { frontmatter: { Owner: "alice" } });
    await turns();
    renamePage(vault, alice, PLAN, MOVED);
    release();
    await assert.rejects(saved, refusedAs("CONFLICT"));
    assert.deepEqual(vault.lines(), []);
    await alice.close();
  });

  it("a rename that waits to be written goes to disk at the end of the session, in the name of who renamed", async () => {
    const vault = createVault({ pages: byAlice() });
    const alice = await ready(openDevice(vault, "alice"));
    await save(alice, PLAN, { permission: "owner" });
    vault.hooks.before = op => { if (op === "append") failing("EBUSY"); };
    renamePage(vault, alice, PLAN, MOVED);
    await turns();
    vault.hooks.before = null;
    alice.actor = null;
    await alice.close();
    assert.deepEqual(vault.lines().map(line => [line.op, line.actor]), [["update", "alice"], ["move", "alice"]]);
  });

  it("the records are read and written only in the turns that the host gives, one at a time", async () => {
    const vault = createVault({ pages: byAlice() });
    let turn = 0, outside = 0;
    vault.hooks.before = () => { if (turn !== 1) outside++; };
    const exclusive = async work => { await turns(1); turn++; try { return await work(); } finally { turn--; } };
    const alice = await ready(openDevice(vault, "alice", { exclusive }));
    await Promise.all([save(alice, PLAN, { permission: "owner" }), taskStoreOf(alice.app).reload(), save(alice, PLAN, { priority: "high" })]);
    renamePage(vault, alice, PLAN, MOVED);
    await turns();
    await alice.close();
    assert.deepEqual([outside, vault.lines().length], [0, 3]);
  });

  it("when the store changes its layout, the last answers stay until the new place has been read, and changes are written there", async () => {
    const layout = require("../collab/store-layout.js"), OLD = "Agent/collaboration/tasks-db", old = fileOf("alice").replace(FOLDER, OLD);
    const vault = createVault({ pages: byAlice(), files: { [old]: lineOf("alice", PLAN, { permission: "owner" }) } });
    layout.setLayout(1);
    try {
      const alice = await ready(openDevice(vault, "alice"));
      assert.equal(permissionOn(alice), "owner");
      vault.put(fileOf("alice"), vault.texts.get(old));
      vault.texts.delete(old);
      layout.setLayout(2);
      const release = holdOn(vault, "list");
      alice.told.length = 0;
      alice.emit("orbit-store:changed");
      await turns();
      assert.equal(permissionOn(alice), "owner");
      release();
      await save(alice, PLAN, { priority: "high" });
      assert.deepEqual([permissionOn(alice), alice.told[0]], ["owner", null]);
      assert.deepEqual([...vault.texts.keys()], [fileOf("alice")]);
      await alice.close();
    } finally { layout.setLayout(2); }
  });

  it("a write that fails answers with the error and changes nothing, and a rename whose line cannot be written yet is written later", () => withTimers(async pass => {
    const vault = createVault({ pages: byAlice() });
    const alice = await ready(openDevice(vault, "alice"));
    await save(alice, PLAN, { permission: "owner" });
    vault.hooks.before = op => { if (op === "append") throw Object.assign(new Error("ENOSPC: no space left"), { code: "ENOSPC" }); };
    await assert.rejects(save(alice, PLAN, { permission: "team" }), /ENOSPC/);
    assert.equal(permissionOn(alice), "owner");
    renamePage(vault, alice, PLAN, MOVED);
    await turns();
    assert.equal(permissionOn(alice, MOVED), "owner");
    assert.equal(vault.lines().length, 1);
    vault.hooks.before = null;
    await pass(2000);
    assert.deepEqual(vault.lines().map(line => line.op), ["update", "move"]);
    await alice.close();
  }));

  it("the change event names the pages whose answer changed, and null when any may have", async () => {
    const vault = createVault({ pages: { ...byAlice(), "Notes/Other.md": { Owner: "alice" } } });
    const alice = await ready(openDevice(vault, "alice"));
    assert.deepEqual(alice.told, [null]);
    await save(alice, PLAN, { permission: "owner" });
    assert.deepEqual(alice.told, [null, [PLAN]]);
    const bob = await ready(openDevice(vault, "bob"));
    await save(alice, "Notes/Other.md", { priority: "high" });
    bob.emit("orbit-sync:pulled", { added: [], modified: [fileOf("alice")], deleted: [] });
    await new Promise(resolve => setTimeout(resolve, 60));
    await turns();
    assert.deepEqual(bob.told, [null, ["Notes/Other.md"]]);
    await alice.close();
    await bob.close();
  });
});

describe("builds that share the vault", () => {
  const readAsDev22 = lines => {
    const pages = new Map();
    for (const line of lines.filter(entry => entry.kind === "doc-meta").sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || a.seq - b.seq)) {
      if (line.op === "delete") pages.delete(line.path);
      else pages.set(line.path, { ...(pages.get(line.path) || {}), ...(line.patch || {}) });
    }
    return pages;
  };

  it("0.1.0-dev.20 to dev.22 read a page's facts from every line this build writes, through a rename, a deletion and a return", async () => {
    const vault = createVault({ pages: byAlice() });
    const alice = await ready(openDevice(vault, "alice")), store = taskStoreOf(alice.app);
    await save(alice, PLAN, { permission: "owner", priority: "high" });
    renamePage(vault, alice, PLAN, MOVED);
    await turns();
    assert.deepEqual(readAsDev22(vault.lines()).get(MOVED), { permission: "owner", priority: "high" });
    await store.documentRemoved(MOVED);
    assert.equal(readAsDev22(vault.lines()).has(MOVED), false);
    await store.documentReturned(MOVED);
    assert.deepEqual(readAsDev22(vault.lines()).get(MOVED), { permission: "owner", priority: "high" });
    await alice.close();
  });

  it("0.1.0-dev.20 to dev.22, which order lines by time alone, also take a change from a slow clock for the newer one", async () => {
    const vault = createVault({ pages: byAlice(), files: { [fileOf("carol")]: lineOf("carol", PLAN, { permission: "team" }, { at: new Date(Date.now() + 5 * 60000).toISOString() }) } });
    const alice = await ready(openDevice(vault, "alice"));
    await save(alice, PLAN, { permission: "owner" });
    assert.equal(readAsDev22(vault.lines()).get(PLAN).permission, "owner");
    await alice.close();
  });

  it("a line of 0.1.0-dev.20 to dev.22 for a new page at a deleted page's path counts for the new page only", async () => {
    const vault = createVault({ pages: byAlice() });
    const alice = await ready(openDevice(vault, "alice")), store = taskStoreOf(alice.app);
    await save(alice, PLAN, { permission: "participants" });
    await store.documentRemoved(PLAN);
    vault.put(fileOf("alice"), vault.texts.get(fileOf("alice")) + lineOf("alice", PLAN, { permission: "owner" }, { at: new Date(Date.now() + 1000).toISOString() }));
    await store.reload();
    assert.equal(permissionOn(alice), "owner");
    assert.equal(store.removedDocument(PLAN).documentId, "");
    await alice.close();
  });

  it("lines of 0.1.0-dev.20 to dev.22 and their task lines stay readable, and nothing rewrites them", async () => {
    const task = `${JSON.stringify({ schema: 1, op: "migrate", actor: "alice", device: "board", at: ago(90), record: { id: "55555555-5555-4555-8555-555555555555", title: "Old task" } })}\n`;
    const old = lineOf("alice", PLAN, { permission: "owner" }, { at: ago(60) }) + task;
    const vault = createVault({ pages: byAlice(), files: { [fileOf("alice")]: old } });
    const alice = await ready(openDevice(vault, "alice"));
    assert.deepEqual([permissionOn(alice), taskStoreOf(alice.app).taskLines()[0].record.title], ["owner", "Old task"]);
    await save(alice, PLAN, { priority: "low" });
    assert.ok(vault.texts.get(fileOf("alice")).startsWith(old));
    assert.equal(permissionOn(alice), "owner");
    await alice.close();
  });
});
