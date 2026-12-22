import assert from "node:assert/strict";
import { test } from "node:test";
import { identityWith, team } from "./vault-device.mjs";

test("Undo cannot return a folder to the root or remove a note from a protected folder", async t => {
  const { d, identity } = await team(t, { identity: identityWith({ actor: "maint" }) });
  await d.on(d.plugin.moveToFolder(d.items("Work/a.md"), d.item("Guides")));
  await d.on(d.plugin.moveToFolder(d.items("Other"), d.item("Work")));
  const drops = (await d.history()).filter(entry => entry.type === "drop");
  assert.equal(drops.length, 2);
  identity.state.actor = "bob";
  for (const entry of drops) await d.on(d.plugin.undo(entry));
  assert.deepEqual([d.text("Guides/a.md"), d.text("Work/Other/b.md")], ["a", "b"]);
  assert.equal((await d.history()).filter(entry => entry.type === "undo").length, 0);
});

test("a denied path or property stops the entire plan before even the allowed writes", async t => {
  const { d } = await team(t);
  const move = { kind: "path", from: "Work/a.md", to: "Other/a.md", folder: false };
  for (const denied of [
    { kind: "mkdir", path: "Root" },
    { kind: "rmdir", path: "Guides" },
    { kind: "path", from: "Other/b.md", to: "b.md", folder: false },
    { kind: "property", path: "Guides/g.md", before: null, after: { key: "workspace", value: "agent" } },
  ]) {
    const prop = denied.kind === "property";
    const ok = await d.on(d.plugin.applyPlan({ changes: prop ? [denied] : [], ops: prop ? [move] : [move, denied] }, { type: "restore" }));
    assert.equal(ok, false, denied.kind);
    assert.equal(d.text("Work/a.md"), "a", denied.kind);
    assert.equal(d.text("Guides/g.md"), "g", denied.kind);
  }
});

test("a section change, a log tag and a same-folder drop need edit rights, including inside the editor callback", async t => {
  const { d, identity } = await team(t);
  const api = identity.plugin.api.access;
  const can = api.can;
  let deny = true;
  api.can = (action, path, opts) => deny && action === "edit" && path === "Work/a.md"
    ? { ok: false, enforced: true, reason: "document", owners: ["ann"] }
    : can(action, path, opts);
  await d.on(d.plugin.moveItems(d.items("Other/b.md", "Work/a.md"), "agent"));
  await d.on(d.plugin.markItems(d.items("Work/a.md", "Guides/g.md"), "record", true));
  await d.on(d.plugin.dropItems(d.items("Work/a.md"), "Work", { section: "agent" }));
  assert.deepEqual([d.text("Work/a.md"), d.text("Other/b.md"), d.text("Guides/g.md")], ["a", "b", "g"]);
  assert.ok(d.notices().some(message => message.includes("ann")));
  const fm = d.app.fileManager;
  const process = fm.processFrontMatter;
  fm.processFrontMatter = (file, fn) => process(file, props => { deny = true; fn(props); });
  deny = false;
  await d.on(d.plugin.moveItems(d.items("Work/a.md"), "agent"));
  deny = false;
  await d.on(d.plugin.markItems(d.items("Work/a.md"), "record", true));
  assert.equal(d.text("Work/a.md"), "a");
  assert.equal((await d.history()).filter(entry => entry.type === "move").length, 0);
});

test("a move checks the actual collision name and checks permission again after an asynchronous disk probe", async t => {
  const { d, identity } = await team(t, { files: { "Other/a.md": "original" } });
  identity.state.rules = { "Other/a 1.md": { owners: ["ann"], editors: [] } };
  await d.on(d.plugin.moveToFolder(d.items("Work/a.md"), d.item("Other")));
  assert.equal(d.text("Work/a.md"), "a");
  identity.state.rules = {};
  const { adapter } = d.app.vault;
  const exists = adapter.exists.bind(adapter);
  adapter.exists = async path => {
    const found = await exists(path);
    if (path === "Other/a 1.md") identity.state.rules = { "Other/": { owners: ["ann"], editors: [] } };
    return found;
  };
  await d.on(d.plugin.moveToFolder(d.items("Work/a.md"), d.item("Other")));
  assert.equal(d.text("Work/a.md"), "a");
  assert.equal(d.text("Other/a 1.md"), null);
});

test("a drop of several notes moves none of them when one may not take its final name", async t => {
  const { d, identity } = await team(t, { files: { "Work/z.md": "z", "Other/z.md": "original" } });
  identity.state.rules = { "Other/z 1.md": { owners: ["ann"], editors: [] } };
  await d.on(d.plugin.moveToFolder(d.items("Work/a.md", "Work/z.md"), d.item("Other")));
  assert.deepEqual([d.text("Work/a.md"), d.text("Work/z.md")], ["a", "z"]);
});

test("rights lost while an Undo waits behind another change stop the whole Undo, not only the refused part", async t => {
  const { d, identity } = await team(t, { files: { "Work/z.md": "z" } });
  await d.on(d.plugin.moveToFolder(d.items("Work/a.md", "Work/z.md"), d.item("Other")));
  const [drop] = await d.history();
  const ready = Promise.withResolvers();
  d.plugin.moveQueue = ready.promise;
  const undo = d.plugin.undo(drop);
  await d.clock.advance(50);
  identity.state.rules = { "Work/a.md": { owners: ["ann"], editors: [] } };
  ready.resolve();
  await d.on(undo);
  assert.deepEqual([d.text("Other/a.md"), d.text("Other/z.md")], ["a", "z"]);
});

test("Restore says who is in charge instead of opening a dialog for a change that would be refused", async t => {
  const { d, identity } = await team(t);
  await d.on(d.plugin.moveToFolder(d.items("Work/a.md"), d.item("Other")));
  const [drop] = await d.history();
  identity.state.rules = { "Work/": { owners: ["ann"], editors: [] } };
  await d.on(d.plugin.restore(drop));
  assert.ok(!d.modal);
  assert.ok(d.lastNotice().message.includes("ann"));
});

test("an Undo that cannot save the rules leaves the files where they are", async t => {
  const { d } = await team(t, { identity: identityWith({ actor: "maint" }), files: { ".split-explorer": "/Work/Specs\n", "Work/Specs/s.md": "s" } });
  await d.on(d.plugin.moveToFolder(d.items("Work/Specs"), d.item("Other")));
  const [drop] = await d.history();
  d.faults.fail("writeFile", { path: /\.split-explorer$/ });
  await d.on(d.plugin.undo(drop));
  await d.settle();
  d.faults.assertUsed();
  assert.deepEqual([d.text("Other/Specs/s.md"), d.text(".split-explorer")], ["s", "/Other/Specs\n"]);
});

test("a queued host link update rechecks the move when it finally calls the vault", async t => {
  const { d, identity } = await team(t);
  const fm = d.app.fileManager;
  const queue = fm.runAsyncLinkUpdate;
  fm.runAsyncLinkUpdate = work => queue(async refs => {
    identity.state.rules = { "Other/": { owners: ["ann"], editors: [] } };
    return work(refs);
  });
  await d.on(d.plugin.moveToFolder(d.items("Work/a.md"), d.item("Other")));
  assert.deepEqual([d.text("Work/a.md"), d.text("Other/a.md")], ["a", null]);
  assert.equal((await d.history()).filter(entry => entry.type === "drop").length, 0);
});

test("a queued drop never moves a replacement or writes a section to it", async t => {
  const { d } = await team(t);
  const ready = Promise.withResolvers();
  d.plugin.moveQueue = ready.promise;
  const queued = d.plugin.dropItems(d.items("Work/a.md"), "Other", { section: "agent" });
  await d.on(d.app.vault.delete(d.item("Work/a.md")));
  await d.on(d.app.vault.create("Work/a.md", "replacement"));
  ready.resolve();
  await d.on(queued);
  assert.deepEqual([d.text("Work/a.md"), d.text("Other/a.md")], ["replacement", null]);
});

test("a rules write in the queue must still be allowed when it reaches disk", async t => {
  for (const scope of ["vault", "device"]) {
    const { d, identity } = await team(t, { identity: identityWith({ actor: "maint" }) });
    const key = scope === "vault" ? "vaultWrite" : "settingsWrite";
    const wait = Promise.withResolvers();
    d.plugin[key] = wait.promise;
    const save = d.plugin.saveRulesEdit(scope, "/Other", d.plugin.rulesOf(scope));
    identity.state.actor = "bob";
    wait.resolve(true);
    assert.equal(await d.on(save), false, scope);
    assert.equal(d.text(".split-explorer"), null);
    assert.ok(!d.plugin.settings.rules.includes("/Other"));
  }
});

test("permission lost between two moves stops the next one, leaving the allowed move recorded", async t => {
  const { d, identity } = await team(t, { files: { "Work/z.md": "last" } });
  const fm = d.app.fileManager;
  const rename = fm.renameFile;
  fm.renameFile = async (file, to) => {
    await rename(file, to);
    identity.state.rules = { "Other/": { owners: ["ann"], editors: [] } };
  };
  await d.on(d.plugin.moveToFolder(d.items("Work/a.md", "Work/z.md"), d.item("Other")));
  assert.deepEqual([d.text("Other/a.md"), d.text("Work/z.md")], ["a", "last"]);
  assert.deepEqual((await d.history())[0].changes.map(c => c.from), ["Work/a.md"]);
});

test("compound plans follow the same note through intermediate paths", async t => {
  const { d } = await team(t);
  const ops = [
    { kind: "path", from: "Work/a.md", to: "Other/tmp.md", folder: false },
    { kind: "path", from: "Other/tmp.md", to: "Work/new.md", folder: false },
  ];
  await d.on(d.plugin.applyPlan({ changes: [], ops }, { type: "restore" }));
  assert.equal(d.text("Work/new.md"), "a");
});
