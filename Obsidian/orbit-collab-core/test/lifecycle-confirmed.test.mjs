import { test } from "node:test";
import assert from "node:assert/strict";

import { createDevice, decisionAbout, uuid } from "./helpers/lifecycle-devices.mjs";

const DECISION = uuid(1);

async function deviceWith(t, files, options = {}) {
  const device = createDevice({ files, ...options });
  t.after(() => device.dispose());
  await device.start();
  return device;
}
test("archive destinations must be inside an archive and belong to just one root", async t => {
  const device = await deviceWith(t, { "Notes/a.md": "a", "Notes/b.md": "b" });
  const paths = ["Notes/a.md"];
  for (const to of ["Notes/renamed.md", "Archive/../live.md", "Archive/.hidden/x", "Collaboration/Archive/x", "Archive", 3]) {
    await assert.rejects(device.service.apply({ action: "archive", paths, to, dryRun: true }), { code: "INVALID_ARGUMENT", message: /inside the archive/ });
  }
  await assert.rejects(device.service.apply({ action: "archive", paths: [...paths, "Notes/b.md"], to: "Archive/one.md" }), /inside the archive/);
  assert.deepEqual(device.operations(), []);
  await device.service.apply({ action: "archive", paths, to: "归档/mine/a.md" });
  assert.ok(device.has("归档/mine/a.md"));
});

test("a document operation cannot take the store, its parent, hidden files or an archive", async t => {
  const device = await deviceWith(t, { "Agent/collaboration/events/a.json": "data", "Archive/page.md": "page", "Notes/mine.md": "keep" });
  for (const action of ["archive", "delete"]) {
    for (const path of ["Collaboration/store.json", "Collaboration", "Agent", "Agent/collaboration/events", ".obsidian", "Archive/page.md", "/"]) {
      await assert.rejects(device.service.apply({ action, paths: ["Notes/mine.md", path], dryRun: true }), { code: "INVALID_ARGUMENT", message: /not a live document/ }, path);
    }
  }
  assert.deepEqual(device.operations(), []);
});

function whileWaiting(device, change) {
  const { service } = device, original = service.withSync.bind(service);
  service.withSync = (work, options) => original(async () => { await change(); return work(); }, options);
}

test("a page that is replaced while a deletion waits for Orbit Sync stays, and nothing is recorded", async t => {
  const device = await deviceWith(t, { "Notes/a.md": "chosen by alice\n", "Notes/b.md": "b\n" });
  whileWaiting(device, () => device.put("Notes/a.md", "another page, pulled meanwhile\n"));
  await assert.rejects(device.service.apply({ action: "delete", paths: ["Notes"] }), /Notes\/a\.md changed in the meantime, so nothing was done/);
  assert.deepEqual([device.paths("Notes/"), device.trashed, device.operations()], [["Notes/a.md", "Notes/b.md"], [], []]);
});

test("a page that is replaced while the dialog is open, or an item the member was not shown, stops the operation", async t => {
  const device = await deviceWith(t, { "Notes/a.md": "a\n" });
  const shown = await device.service.impact({ action: "archive", paths: ["Notes/a.md"] });
  await device.journal.mutate("decision", DECISION, decisionAbout("Notes/a.md"));
  await assert.rejects(device.service.apply({ action: "archive", paths: ["Notes/a.md"], shown }), /1 more item\(s\) would go with it now/);
  device.put("Notes/a.md", "another page\n");
  await assert.rejects(device.service.apply({ action: "archive", paths: ["Notes/a.md"], shown }), /changed in the meantime/);
  assert.deepEqual(device.operations(), []);
});

test("trying again finishes only what failed, and never touches a new page at the place of a finished one", async t => {
  const device = await deviceWith(t, { "Notes/a.md": "![[Attachments/a.png]]\n", "Notes/b.md": "![[Attachments/b.png]]\n", "Attachments/a.png": "a", "Attachments/b.png": "b" });
  await device.journal.mutate("decision", DECISION, decisionAbout("Notes/b.md"));
  device.gate.faults.fail("trash", { path: "Notes/b.md", code: "EBUSY" });
  const { operation } = await device.service.apply({ action: "delete", paths: ["Notes/a.md", "Notes/b.md"], choices: { ["decision:" + DECISION]: "delete", "attachment:Attachments/a.png": "delete", "attachment:Attachments/b.png": "delete" } });
  assert.equal(operation.state, "partial");
  assert.deepEqual([device.has("Attachments/a.png"), device.has("Attachments/b.png"), device.shows("decision", DECISION)], [false, true, true]);
  device.put("Notes/a.md", "a new page by bob\n");
  await device.settle();
  assert.equal(device.service.partials().length, 1);
  const again = await device.service.retry(operation.id);
  assert.equal(again.state, "applied");
  assert.deepEqual(device.paths("Notes/"), ["Notes/a.md"]);
  assert.deepEqual([device.has("Attachments/b.png"), device.shows("decision", DECISION)], [false, false]);
});

test("after a quit in the middle of a deletion the next start finishes it only for the same page and the same account, and asks about a page that changed", async t => {
  for (const [what, change, expected] of [
    ["unchanged", () => {}, ["applied", false, false]],
    ["rewritten", device => device.put("Notes/a.md", "rewritten by bob\n"), ["partial", true, true]],
    ["another account", device => device.as("carol"), ["rolled-back", true, true]],
  ]) {
    const device = await deviceWith(t, { "Notes/a.md": "a\n" }, { admins: ["carol"] });
    await device.journal.mutate("decision", DECISION, decisionAbout("Notes/a.md"));
    device.gate.cutWith(entry => (entry.op === "trash" ? "before" : null));
    void device.service.apply({ action: "delete", paths: ["Notes/a.md"], choices: { ["decision:" + DECISION]: "delete" } });
    await new Promise(resolve => device.gate.program.endings.add(resolve));
    change(device);
    await device.restart();
    assert.deepEqual([device.service.operations()[0].state, device.has("Notes/a.md"), device.shows("decision", DECISION)], expected, what);
    assert.equal(device.notices.length, what === "unchanged" ? 0 : 1, what);
    if (what !== "rewritten") continue;
    assert.match(device.notices[0], /interrupted during the delete of Notes\/a\.md and cannot tell what became of it/);
    assert.equal((await device.service.retry(device.service.operations()[0].id)).state, "rolled-back", "trying again never takes what changed");
    assert.deepEqual([device.textOf("Notes/a.md"), device.shows("decision", DECISION), device.service.partials().length], ["rewritten by bob\n", true, 0]);
  }
});

test("settling what lost its page archives only the items the maintainer was shown", async t => {
  const other = uuid(2), device = await deviceWith(t, { "Notes/a.md": "a\n", "Notes/b.md": "b\n" });
  await device.journal.mutate("decision", DECISION, decisionAbout("Notes/a.md"));
  await device.journal.mutate("decision", other, decisionAbout("Notes/b.md"));
  const moveAway = async name => { await device.vault.rename(device.file("Notes/" + name), "Archive/" + name); await device.workspace.scan(); };
  await device.vault.createFolder("Archive");
  await moveAway("a.md");
  const shown = await device.service.settleImpact({});
  assert.deepEqual(shown.items.map(item => item.id), [DECISION]);
  await moveAway("b.md");
  await device.service.settle({ choices: Object.fromEntries(shown.items.map(item => [item.key, item.choice])), dryRun: false, shown });
  assert.deepEqual([device.shows("decision", DECISION), device.shows("decision", other)], [false, true]);
});

test("a service that is stopped leaves no listener on the vault or the workspace, however often the plugin is reloaded", async t => {
  const device = await deviceWith(t, { "Notes/a.md": "a\n" }), { LifecycleService } = device.load("orbit-collab-core/lifecycle-service.js");
  const listeners = [device.app.vault, device.app.workspace].map(source => {
    const own = new Set(), { on, offref } = source;
    t.mock.method(source, "on", (name, callback) => { const reference = on(name, callback); own.add(reference); return reference; });
    t.mock.method(source, "offref", reference => { offref(reference); own.delete(reference); });
    return own;
  });
  for (let round = 0; round < 2; round += 1) {
    const service = new LifecycleService(device.plugin);
    await service.start();
    assert.ok(listeners.every(own => own.size > 0));
    service.dispose();
    assert.deepEqual(listeners.map(own => own.size), [0, 0]);
  }
});

test("an operation names every file the member may not touch and changes nothing, and a locked picture stays when its page goes", async t => {
  const access = { schema: 1, enforce: true, rules: { "Notes/Legal/": { owners: ["maint"], editors: ["maint"] }, "Attachments/Legal/": { owners: ["maint"], editors: ["maint"] } } };
  const device = await deviceWith(t, { "Notes/Legal/contract.md": "contract\n", "Notes/mine.md": "![[seal.png]]\n", "Attachments/Legal/seal.png": "seal" }, { login: "bob", admins: ["maint"], access });
  for (const action of ["archive", "delete"]) for (const dryRun of [true, false]) {
    await assert.rejects(device.service.apply({ action, paths: ["Notes"], dryRun }), /Notes\/Legal\/contract\.md \(@maint\)/, action);
  }
  assert.deepEqual(device.operations(), []);
  await device.journal.mutate("decision", DECISION, decisionAbout("Notes/Legal/contract.md"));
  const quiet = await device.service.intercept("delete", [device.file("Notes")], { quiet: true });
  assert.match(quiet.failed.message, /contract\.md/, "code that deletes the folder learns that it was refused");
  const { operation, impact } = await device.service.apply({ action: "archive", paths: ["Notes/mine.md"] });
  assert.deepEqual([impact.attachments.collected[0].locked, impact.attachments.collected[0].incharge, operation.attachments[0].choice], [true, "maint", "keep"]);
  assert.ok(device.has("Attachments/Legal/seal.png"));
});

test("a page selected together with its folder is part of the folder, whatever the order of the selection", async t => {
  for (const paths of [["Project", "Project/b.md"], ["Project/b.md", "Project"]]) {
    const device = await deviceWith(t, { "Project/a.md": "a\n", "Project/b.md": "b\n" });
    const { operation } = await device.service.apply({ action: "archive", paths });
    assert.equal(operation.state, "applied");
    assert.deepEqual([operation.documents.map(entry => entry.path), device.paths("Project/")], [["Project", "Project/a.md", "Project/b.md"], []]);
  }
});

test("while the folder rules are only a notice, a member archives and deletes in a ruled folder as before", async t => {
  const access = { schema: 1, enforce: false, rules: { "Team/": { owners: ["maint"], editors: ["maint"] } } };
  const device = await deviceWith(t, { "Team/plan.md": "plan\n", "Team/old.md": "old\n" }, { login: "bob", admins: ["maint"], access });
  assert.equal((await device.service.apply({ action: "archive", paths: ["Team/plan.md"] })).operation.state, "applied");
  assert.equal((await device.service.apply({ action: "delete", paths: ["Team"] })).operation.state, "applied");
});
