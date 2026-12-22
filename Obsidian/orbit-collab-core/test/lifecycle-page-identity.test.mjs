import { test } from "node:test";
import assert from "node:assert/strict";

import { createGitLab, realGit } from "../../orbit-testkit/git.mjs";
import { connect, createDevice, decisionAbout, pageWithId, startDevice, threadOn, uuid } from "./helpers/lifecycle-devices.mjs";

const DECISION = uuid(1), THREAD = uuid(2), OTHER = uuid(3);
const OWN = "11111111-1111-4111-8111-111111111111", FOREIGN = "22222222-2222-4222-8222-222222222222";
const deleteAll = { ["decision:" + DECISION]: "delete", ["comment:" + THREAD]: "delete" };

async function deviceWith(t, files, options = {}) {
  const device = createDevice({ files, ...options });
  t.after(() => device.dispose());
  await device.start();
  return device;
}
const shown = device => [device.shows("decision", DECISION), device.shows("comment", THREAD)];

test("a new page with the name of a deleted one leaves deleted what was deleted with the old one", async t => {
  for (const [old, next] of [["draft for the board\n", ""], ["", ""], ["draft for the board\n", "the next version\n"]]) {
    const device = await deviceWith(t, { "Untitled.md": old });
    await device.journal.mutate("decision", DECISION, decisionAbout("Untitled.md"));
    await device.journal.mutate("comment", THREAD, threadOn(THREAD, "Untitled.md"));
    await device.service.apply({ action: "delete", paths: ["Untitled.md"], choices: deleteAll });
    await device.vault.create("Untitled.md", next);
    await device.settle();
    assert.deepEqual(shown(device), [false, false], JSON.stringify([old, next]));
    assert.deepEqual(device.operations(), ["delete:applied"]);
  }
});

test("a deleted page that comes back brings back what went with it, and stays the same page when it is edited next", async t => {
  const device = await deviceWith(t, { "Notes/plan.md": "# Plan\n" });
  await device.journal.mutate("decision", DECISION, decisionAbout("Notes/plan.md"));
  await device.journal.mutate("comment", THREAD, threadOn(THREAD, "Notes/plan.md"));
  await device.service.apply({ action: "delete", paths: ["Notes/plan.md"], choices: deleteAll });
  assert.deepEqual(shown(device), [false, false]);
  device.put("Notes/plan.md", "# Another plan\n");
  await device.settle();
  assert.deepEqual(shown(device), [false, false]);
  device.put("Notes/plan.md", "\uFEFF# Plan\r\n");
  await device.settle();
  assert.deepEqual(shown(device), [true, true]);
  device.put("Notes/plan.md", "# Plan, second version\n");
  await device.settle();
  assert.deepEqual(shown(device), [true, true]);
  assert.deepEqual(device.operations(), ["delete:applied", "restore:applied"]);
});

test("a page keeps its own ID even if the metadata cache was empty at archive time and the text changed later", async t => {
  const page = (id, text) => "---\norbit_document_id: " + id + "\n---\n" + text;
  const device = await deviceWith(t, { "Notes/plan.md": page(OWN, "one\n") });
  await device.journal.mutate("decision", DECISION, decisionAbout("Notes/plan.md"));
  const cached = device.app.metadataCache.getFileCache;
  device.app.metadataCache.getFileCache = () => null;
  const { operation } = await device.service.apply({ action: "archive", paths: ["Notes/plan.md"] });
  device.app.metadataCache.getFileCache = cached;
  assert.equal(operation.documents[0].documentId, OWN);
  const archived = device.paths("Archive/")[0];
  device.drop(archived);
  device.put("Notes/plan.md", page(FOREIGN, "one\n"));
  await device.settle();
  assert.equal(device.shows("decision", DECISION), false, "another ID is another page");
  device.put("Notes/plan.md", page(OWN, "a completely different text\n"));
  await device.settle();
  assert.equal(device.shows("decision", DECISION), true);
});

test("on a colleague's device a page that came back stays recognized while the colleague edits it", async t => {
  const members = [{ id: "alice" }, { id: "bob" }], files = { "Notes/plan.md": "# Plan\n" };
  const alice = await deviceWith(t, files, { members }), bob = await deviceWith(t, files, { login: "bob", members }), sync = connect(alice, bob);
  const { operation } = await alice.service.apply({ action: "archive", paths: ["Notes/plan.md"] });
  sync();
  await bob.settle();
  assert.deepEqual([...bob.service.facts().tombstones.keys()], ["Notes/plan.md"]);
  bob.drop(operation.documents[0].to);
  bob.put("Notes/plan.md", "# Bob's own page\n");
  await bob.settle();
  assert.equal(bob.service.facts().reverted.has(operation.id), false);
  bob.put("Notes/plan.md", "# Plan\n");
  await bob.settle();
  assert.ok(bob.service.facts().reverted.has(operation.id));
  bob.put("Notes/plan.md", "# Plan, edited by bob\n");
  await bob.settle();
  assert.ok(bob.service.facts().reverted.has(operation.id), "the edit does not make it another page");
  assert.deepEqual(bob.operations(), ["archive:applied"], "only the member who ran it writes the restore record");
});

test("removing an old batch from the archive never brings back what was archived with its page", async t => {
  const device = await deviceWith(t, { "Weekly/plan.md": "week 49\n" });
  await device.journal.mutate("decision", DECISION, decisionAbout("Weekly/plan.md"));
  const { operation } = await device.service.apply({ action: "archive", paths: ["Weekly/plan.md"] });
  await device.vault.create("Weekly/plan.md", "week 50, a new page\n");
  await device.settle();
  await device.vault.trash(device.file(operation.documents[0].to.split("/").slice(0, 2).join("/")));
  await device.settle();
  assert.equal(device.shows("decision", DECISION), false);
  assert.deepEqual(device.operations(), ["archive:applied"]);
});

test("a page moved out of an archived folder by hand brings back its decision even if edited at once", async t => {
  const device = await deviceWith(t, { "Notes/plan.md": "# Plan\n", "Notes/other.md": "other\n" });
  await device.journal.mutate("decision", DECISION, decisionAbout("Notes/plan.md"));
  const { operation } = await device.service.apply({ action: "archive", paths: ["Notes"] });
  await device.vault.createFolder("Notes");
  await device.vault.rename(device.file(operation.documents[0].to + "/plan.md"), "Notes/plan.md");
  device.put("Notes/plan.md", "# Plan, edited before Orbit looked\n");
  await device.settle();
  assert.equal(device.shows("decision", DECISION), true);
  assert.deepEqual(device.operations(), ["archive:applied", "restore:applied"]);
});

test("a colleague's edit surviving a delete in a merge brings the thread back only once Git confirms the page survived", async t => {
  const path = "Notes/plan.md", device = await deviceWith(t, { [path]: "# Plan\n" });
  await device.journal.mutate("comment", THREAD, threadOn(THREAD, path));
  const { operation } = await device.service.apply({ action: "delete", paths: [path], choices: deleteAll });
  const deletion = "1".repeat(40), merge = "2".repeat(40), blob = "3".repeat(40);
  const git = { blobs: async specs => new Map(specs.map(spec => [spec, spec === blob ? { text: "# Plan\n" } : { present: spec === merge + ":" + path }])) };
  const change = { status: "D", oldPath: path, oldBlob: blob, path, newBlob: "" };
  device.lifecycle.ingest([{ sha: deletion, at: Date.parse(operation.at), changes: [change] }], { head: deletion, git });
  device.put(path, "# Plan, changed by Bob\n");
  await device.settle();
  assert.equal(device.shows("comment", THREAD), false);
  device.lifecycle.ingest([], { head: merge, git });
  await device.settle();
  assert.equal(device.shows("comment", THREAD), true);
  assert.deepEqual(device.operations(), ["delete:applied", "restore:applied"]);
});

test("one new page in a deleted folder brings back nothing that was deleted with the folder", async t => {
  const members = [{ id: "alice" }, { id: "bob" }], files = { "Old/a.md": "a\n", "Old/b.md": "b\n" };
  const alice = await deviceWith(t, files, { members }), bob = await deviceWith(t, files, { login: "bob", members }), sync = connect(alice, bob);
  await alice.journal.mutate("decision", DECISION, decisionAbout("Old/a.md"));
  await alice.journal.mutate("comment", THREAD, threadOn(THREAD, "Old/b.md"));
  sync();
  await bob.settle();
  await alice.service.apply({ action: "delete", paths: ["Old"], choices: deleteAll });
  bob.put("Old/new-idea.md", "written before bob had synced\n");
  for (let round = 0; round < 3; round += 1) { sync(); await bob.settle(); await alice.settle(); }
  assert.deepEqual(alice.paths("Old/"), ["Old/new-idea.md"]);
  for (const device of [alice, bob]) {
    assert.deepEqual(shown(device), [false, false], device.login);
    assert.deepEqual(device.operations(), ["delete:applied"], device.login);
  }
});

test("a page of a deleted folder that comes back brings back what belongs to it and leaves the rest deleted", async t => {
  const device = await deviceWith(t, { "Old/a.md": "a ![[Attachments/a.png]]\n", "Old/b.md": "b ![[Attachments/b.png]]\n", "Attachments/a.png": "picture a", "Attachments/b.png": "picture b" });
  await device.journal.mutate("decision", DECISION, decisionAbout("Old/a.md"));
  await device.journal.mutate("comment", THREAD, threadOn(THREAD, "Old/b.md"));
  const { operation } = await device.service.apply({ action: "delete", paths: ["Old"], choices: deleteAll });
  assert.deepEqual(operation.documents.map(entry => entry.path), ["Old", "Old/a.md", "Old/b.md"]);
  device.put("Old/a.md", "a ![[Attachments/a.png]]\n");
  await device.settle();
  assert.deepEqual(shown(device), [true, false]);
  assert.deepEqual([device.has("Attachments/a.png"), device.has("Attachments/b.png")], [true, false]);
  assert.equal(device.service.facts().reverted.has(operation.id), false);
  device.put("Old/b.md", "b ![[Attachments/b.png]]\n");
  await device.settle();
  assert.deepEqual(shown(device), [true, true]);
  assert.ok(device.has("Attachments/b.png"));
  const restores = device.service.operations().filter(entry => entry.action === "restore");
  assert.deepEqual(restores.map(entry => entry.documents.map(document => document.path)), [["Old/a.md"], ["Old", "Old/b.md"]], "the last page names the folder too, so that builds before dev.23 see the operation end");
  assert.ok(device.service.facts().reverted.has(operation.id));
});

test("a folder without a page, or with more pages than a record holds, counts as back only through a move or a restore", async t => {
  const device = await deviceWith(t, { "Pictures/a.png": "picture", "Notes/x.md": "x\n" });
  const { operation } = await device.service.apply({ action: "delete", paths: ["Pictures"] });
  device.put("Pictures/b.png", "another picture");
  await device.settle();
  assert.equal(device.service.facts().reverted.has(operation.id), false);
  const pages = Array.from({ length: 5000 }, (_, number) => "Big/" + number + ".md"), folder = { path: "Big", children: [] };
  const survey = { below: new Map([["Big", pages]]), seen: new Map(pages.map(path => [path, { mark: uuid(9) }])) };
  assert.deepEqual(device.service.documentsOf([folder], survey).map(entry => entry.path), ["Big"]);
  const archived = await device.service.apply({ action: "archive", paths: ["Notes"] });
  await device.vault.rename(device.file(archived.operation.documents[0].to), "Notes");
  await device.settle();
  assert.ok(device.service.facts().reverted.has(archived.operation.id));
});

test("a page dragged out of an archived folder takes its decision and its picture with it, and the rest can still be restored", async t => {
  const device = await deviceWith(t, { "P/a.md": "![[Attachments/a.png]]\n", "P/b.md": "b\n", "P/sub/c.md": "c\n", "P/plan.pdf": "pdf", "Attachments/a.png": "picture" });
  await device.journal.mutate("decision", DECISION, decisionAbout("P/a.md"));
  await device.journal.mutate("decision", OTHER, decisionAbout("P/b.md"));
  const { operation } = await device.service.apply({ action: "archive", paths: ["P"] }), archive = operation.documents[0].to;
  await device.vault.createFolder("P");
  await device.vault.rename(device.file(archive + "/a.md"), "P/a.md");
  await device.settle();
  assert.deepEqual([device.shows("decision", DECISION), device.shows("decision", OTHER)], [true, false]);
  assert.ok(device.has("Attachments/a.png"));
  const plan = await device.service.restore({ path: archive, dryRun: true });
  assert.deepEqual(plan.moves.map(move => move.to).sort(), ["P/b.md", "P/plan.pdf", "P/sub/c.md"]);
  await device.service.restore({ path: archive });
  assert.deepEqual(device.paths("P/"), ["P/a.md", "P/b.md", "P/plan.pdf", "P/sub/c.md"]);
  assert.equal(device.shows("decision", OTHER), true);
  assert.ok(device.file(archive) === null, "the emptied folder leaves the archive");
  assert.ok(device.service.facts().reverted.has(operation.id));
});

test("restoring into a folder that exists refuses a page whose place another page has, before anything moves", async t => {
  const device = await deviceWith(t, { "P/a.md": "a\n", "P/b.md": "b\n" });
  const { operation } = await device.service.apply({ action: "archive", paths: ["P"] }), archive = operation.documents[0].to;
  await device.vault.create("P/b.md", "a new page\n");
  await assert.rejects(device.service.restore({ operation: operation.id }), /P\/b\.md is taken by another document/);
  assert.deepEqual(device.paths("P/"), ["P/b.md"]);
  assert.deepEqual(device.paths(archive), [archive + "/a.md", archive + "/b.md"]);
});

test("restoring one page of an archived folder brings back that page and what belongs to it, and says so before", async t => {
  const device = await deviceWith(t, { "Project/a.md": "a\n", "Project/b.md": "b\n", "Project/c.md": "c\n" });
  await device.journal.mutate("decision", DECISION, decisionAbout("Project/c.md"));
  await device.journal.mutate("decision", OTHER, decisionAbout("Project/b.md"));
  const { operation } = await device.service.apply({ action: "archive", paths: ["Project"] }), page = operation.documents[0].to + "/b.md";
  assert.equal(device.service.restorable(page), true);
  const whole = await device.service.restore({ operation: operation.id, dryRun: true });
  assert.deepEqual(whole.moves.map(move => [move.to, move.pages]), [["Project", 3]]);
  const plan = await device.service.restore({ path: page, dryRun: true });
  assert.deepEqual(plan.moves.map(move => [move.to, move.pages]), [["Project/b.md", 1]]);
  await device.service.restore({ path: page });
  assert.deepEqual(device.paths("Project/"), ["Project/b.md"]);
  assert.deepEqual([device.shows("decision", DECISION), device.shows("decision", OTHER)], [false, true]);
});

test("a page archived a second time can be restored again from its menu", async t => {
  const device = await deviceWith(t, { "Notes/a.md": "a\n", "Notes/b.md": "b\n" });
  await device.journal.mutate("decision", DECISION, decisionAbout("Notes/a.md"));
  const first = await device.service.apply({ action: "archive", paths: ["Notes/a.md", "Notes/b.md"] });
  await device.service.restore({ path: first.operation.documents[0].to });
  const second = await device.service.apply({ action: "archive", paths: ["Notes/a.md"] }), page = second.operation.documents[0].to;
  assert.equal(device.shows("decision", DECISION), false);
  await device.service.restore({ path: page });
  assert.ok(device.has("Notes/a.md"));
  assert.equal(device.shows("decision", DECISION), true);
  await assert.rejects(device.service.restore({ path: page }), /No archive or deletion of/);
});

test("a second page of the same name that comes back does not bring back what was deleted with the first", async t => {
  const device = await deviceWith(t, { "Notes/plan.md": "first\n" });
  await device.journal.mutate("decision", DECISION, decisionAbout("Notes/plan.md"));
  await device.service.apply({ action: "archive", paths: ["Notes/plan.md"] });
  await device.vault.create("Notes/plan.md", "second\n");
  await device.journal.mutate("decision", OTHER, decisionAbout("Notes/plan.md"));
  await device.service.apply({ action: "archive", paths: ["Notes/plan.md"], choices: { ["decision:" + OTHER]: "archive" } });
  const second = device.service.operations().at(-1);
  await device.service.restore({ operation: second.id });
  await device.settle();
  assert.equal(device.textOf("Notes/plan.md"), "second\n");
  assert.deepEqual([device.shows("decision", DECISION), device.shows("decision", OTHER)], [false, true]);
});

test("a page is back only by its own history in Git, not by that of another page at the same path", async t => {
  const path = "Notes/plan.md", first = "first\n", edited = "first, edited later\n", other = pageWithId(9, "another page\n");
  for (const [what, onDisk, history, expected] of [
    ["another page was deleted and came back", first, [null, other, null, other], false],
    ["it came back, was deleted again, and another page has its place", first, [null, first, null, "another page\n"], false],
    ["it came back, was edited, deleted and came back again", first, [null, first, edited, null, edited], true],
    ["it had unsaved changes when it was deleted, and its last commit came back", "first, and words no commit held\n", ["with its operation", first], true],
  ]) {
    const lab = createGitLab(t, { files: { [path]: first } }), device = await startDevice(t, { [path]: onDisk });
    await device.journal.mutate("decision", DECISION, decisionAbout(path));
    const { operation } = await device.service.apply({ action: "delete", paths: [path], choices: { ["decision:" + DECISION]: "delete" } });
    const record = device.paths("Collaboration/log/lifecycle/")[0], start = Date.parse(operation.at);
    history.forEach((text, index) => lab.push("bob", text === "with its operation" ? { [path]: null, [record]: device.textOf(record) } : { [path]: text }, { at: start + (index + 1) * 60000 }));
    const { GitHistory } = device.load("orbit-collab-core/git-history.js");
    device.moves.git = new GitHistory({ root: lab.clone("carol"), gitPath: realGit() });
    device.put(path, history.at(-1));
    await device.moves.refresh();
    await device.settle();
    assert.equal(device.shows("decision", DECISION), expected, what);
  }
});

test("the metadata cache never decides that a page is back", async t => {
  const path = "Notes/plan.md", device = await startDevice(t, { [path]: pageWithId(8, "first\n") });
  await device.journal.mutate("decision", DECISION, decisionAbout(path));
  const { metadataCache } = device.app, read = metadataCache.getFileCache, stale = read(device.file(path));
  await device.service.apply({ action: "delete", paths: [path], choices: deleteAll });
  device.put(path, pageWithId(9, "another page\n"));
  metadataCache.getFileCache = file => (file.path === path ? stale : read(file));
  await device.service.reconcile();
  metadataCache.getFileCache = read;
  await device.settle();
  assert.equal(device.shows("decision", DECISION), false);
});

test("a restore refuses a page that took the place of the archived or the deleted one, in the preview too", async t => {
  const path = "Notes/plan.md", other = pageWithId(9, "another page\n");
  for (const [text, replace] of [[pageWithId(8, "first\n"), (device, at) => device.put(at, other)], ["first\n", (device, at) => { device.drop(at); device.put(at, "a page without an ID\n"); }]]) {
    for (const action of ["archive", "delete"]) {
      const device = await startDevice(t, { [path]: text });
      await device.journal.mutate("decision", DECISION, decisionAbout(path));
      const { operation } = await device.service.apply({ action, paths: [path], choices: { ["decision:" + DECISION]: action } }), at = operation.documents[0].to || path;
      if (action === "archive") replace(device, at); else device.put(at, other);
      await device.settle();
      const left = device.textOf(at);
      for (const dryRun of [true, false]) await assert.rejects(device.service.restore({ operation: operation.id, dryRun }), /another document/);
      assert.deepEqual([device.textOf(at), device.shows("decision", DECISION)], [left, false], action);
    }
  }
});

test("an archived page that was corrected in the archive can be restored", async t => {
  const device = await startDevice(t, { "Notes/plan.md": "first\n" });
  await device.journal.mutate("decision", DECISION, decisionAbout("Notes/plan.md"));
  const { operation } = await device.service.apply({ action: "archive", paths: ["Notes/plan.md"] }), archived = operation.documents[0].to;
  device.put(archived, pageWithId(9, "a different page\n"));
  await assert.rejects(device.service.restore({ path: archived, dryRun: true }), /another document/);
  device.put(archived, "first, corrected\n");
  await device.service.restore({ path: archived });
  assert.deepEqual([device.textOf("Notes/plan.md"), device.shows("decision", DECISION)], ["first, corrected\n", true]);
});

test("a page that is replaced between two moves of a restore ends it, and nothing stays half restored", async t => {
  const device = await startDevice(t, { "Notes/a.md": pageWithId(7, "a\n"), "Notes/b.md": pageWithId(8, "b\n") });
  const { operation } = await device.service.apply({ action: "archive", paths: ["Notes/a.md", "Notes/b.md"] }), [first, second] = operation.documents.map(entry => entry.to);
  device.gate.faults.after("move", { path: first }, () => device.put(second, pageWithId(9, "another\n")));
  await assert.rejects(device.service.restore({ operation: operation.id }), /another document/);
  assert.deepEqual([device.paths("Notes/"), device.has(first), device.operations()], [[], true, ["archive:applied"]]);
});

test("the last page dragged out of an archived folder leaves the other files of the folder restorable", async t => {
  const device = await startDevice(t, { "Notes/plan.md": "first\n", "Notes/a.pdf": "file" });
  const { operation } = await device.service.apply({ action: "archive", paths: ["Notes"] }), archive = operation.documents[0].to;
  await device.vault.createFolder("Notes");
  await device.vault.rename(device.file(archive + "/plan.md"), "Notes/plan.md");
  await device.settle();
  assert.equal(device.service.facts().reverted.has(operation.id), false);
  await device.service.restore({ path: archive });
  assert.deepEqual([device.textOf("Notes/a.pdf"), device.service.facts().reverted.has(operation.id)], ["file", true]);
});

test("restoring a folder waits until Obsidian has read every file in it, so that no file goes back unasked", async t => {
  const device = await startDevice(t, { "Notes/plan.md": "first\n", "Notes/Legal/quote.pdf": "file" });
  const { operation } = await device.service.apply({ action: "archive", paths: ["Notes"] }), quote = operation.documents[0].to + "/Legal/quote.pdf";
  device.drop(quote);
  device.put(quote, "file", { indexed: false });
  await assert.rejects(device.service.restore({ operation: operation.id }), /still reading .*quote\.pdf/);
  assert.equal(device.textOf(quote), "file");
});

test("a page that two operations archived one after the other moves back once, and both are undone", async t => {
  const path = "Notes/plan.md", members = [{ id: "alice" }, { id: "bob" }], options = { members, admins: ["alice", "bob"] };
  const alice = await startDevice(t, { [path]: "first\n" }, options), bob = await startDevice(t, { [path]: "first\n" }, { ...options, login: "bob" }), sync = connect(alice, bob);
  const { operation } = await alice.service.apply({ action: "archive", paths: [path] });
  sync();
  await bob.settle();
  await bob.vault.rename(bob.file(operation.documents[0].to), path);
  const again = await bob.service.apply({ action: "archive", paths: [path] });
  const preview = await bob.service.restore({ path: again.operation.documents[0].to, dryRun: true });
  assert.deepEqual(preview.moves.map(move => move.to), [path]);
  await bob.service.restore({ path: again.operation.documents[0].to });
  assert.deepEqual([bob.textOf(path), bob.service.facts().reverted.size], ["first\n", 2]);
});
