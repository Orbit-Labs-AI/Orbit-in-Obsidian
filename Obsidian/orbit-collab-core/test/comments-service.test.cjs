"use strict";
const { afterEach, test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const md = require("../markdown");
const { createClock } = require("../../orbit-testkit/clock.mjs");
const { makeHint, hintPath } = require("../anchor-hints");
const { anchorHash } = require("../comment-anchor");
const { sharedVault, device, disposeDevices, documentThread, CommentsService } = require("./comment-service-fixture.cjs");

afterEach(() => disposeDevices());

const twoNotes = () => sharedVault({ "Notes/a.md": "Before\nA selected passage\nAfter\n", "Notes/b.md": "Intro\nAnother passage here\nEnd\n" });
const hintFor = (vault, root, { writer, device: deviceId, at = new Date().toISOString(), anchor = root.values.anchor, from = 7, to = 25 }) =>
  makeHint({ topicId: root.id, writer, device: deviceId, source: "mapped", anchor, path: root.values.anchor.path, raw: vault.files.get(root.values.anchor.path), from, to, at });
const hintNames = (vault, topicId) => [...vault.files.keys()].filter(file => file.includes(`/${topicId}--`));

test("the service has every method that Orbit Identity requires of a comments provider, sourcesReady among them", () => {
  const identity = require("node:fs").readFileSync(require("node:path").join(__dirname, "../../orbit-identity/src/plugin.js"), "utf8");
  const required = [.../const PROVIDER_METHODS = Object\.freeze\(\[([^\]]+)\]\)/.exec(identity)[1].matchAll(/"([A-Za-z]+)"/g)].map(match => match[1]);
  assert.ok(required.includes("sourcesReady"));
  assert.deepEqual(required.filter(name => typeof CommentsService.prototype[name] !== "function"), []);
});

test("disposing the comments service disposes its diagnostics logger", async () => {
  const vault = sharedVault(), alice = device(vault);
  let disposed = 0;
  alice.comments.logger = { error() {}, perf() {}, dispose() { disposed++; } };
  alice.comments.dispose();
  assert.equal(disposed, 1);
  assert.equal(alice.comments.logger, null);
});

test("one unreadable note never keeps the threads of other notes from attaching in the same pass", async () => {
  const vault = twoNotes(), alice = device(vault);
  const first = await documentThread(alice, vault, { filePath: "Notes/a.md" });
  const second = await documentThread(alice, vault, { filePath: "Notes/b.md", from: 6, to: 21 });
  const failures = [];
  alice.comments.logger = { error: (event, error, data) => failures.push({ event, data }), perf() {}, dispose() {} };
  alice.comments.locations.clear();
  vault.failing.add("Notes/a.md");
  await alice.comments.refresh();
  assert.equal(alice.comments.location(second.id).status, "attached");
  assert.equal(alice.comments.location(first.id).status, "pending");
  assert.deepEqual(failures.map(item => [item.event, item.data?.path]), [["comments.read-failed", "Notes/a.md"]]);
  vault.failing.clear();
  await alice.comments.refresh();
  assert.equal(alice.comments.location(first.id).status, "attached");
});

test("a thread that cannot be placed never stops the threads of other notes: its last place stays, and the failure is reported once per text", async () => {
  const vault = twoNotes(), alice = device(vault);
  const first = await documentThread(alice, vault, { filePath: "Notes/a.md" }), second = await documentThread(alice, vault, { filePath: "Notes/b.md", from: 6, to: 21 });
  await alice.comments.refresh();
  const failures = [], placeIn = alice.comments.placeIn, kept = alice.comments.locations.get(first.id);
  alice.comments.logger = { error: (event, error, data) => failures.push([event, error.message, data?.path]), perf() {}, dispose() {} };
  alice.comments.placeIn = function (root, ...rest) { if (root.id === first.id) throw new Error("Unexpected structure"); return placeIn.call(this, root, ...rest); };
  for (const file of ["Notes/a.md", "Notes/b.md"]) vault.put(file, vault.files.get(file) + "One more line.\n");
  await alice.workspace.scan();
  for (let pass = 0; pass < 3; pass++) await alice.comments.refresh();
  assert.equal(alice.comments.location(second.id).status, "attached");
  assert.equal(alice.comments.location(first.id).status, "pending");
  assert.ok(alice.comments.locations.get(first.id) === kept, "the last proven place stays");
  assert.deepEqual(failures, [["comments.place-failed", "Unexpected structure", "Notes/a.md"]]);
  assert.equal((await alice.comments.threads({})).threads.length, 2);
  delete alice.comments.placeIn;
  await alice.comments.refresh();
  assert.equal(alice.comments.location(first.id).status, "attached");
});

test("a thread whose passage cannot be described keeps its card, and the list still holds every other thread", async () => {
  const vault = twoNotes(), alice = device(vault), failures = [];
  const first = await documentThread(alice, vault, { filePath: "Notes/a.md" }), second = await documentThread(alice, vault, { filePath: "Notes/b.md", from: 6, to: 21 });
  await alice.comments.refresh();
  const model = require("../comment-read-model"), threadModel = model.threadModel;
  alice.comments.logger = { error: (event, error, data) => failures.push([event, data?.path]), perf() {}, dispose() {} };
  model.threadModel = (root, replies, options) => { if (root.id === first.id && options.text !== null) throw new Error("Unexpected structure"); return threadModel(root, replies, options); };
  try {
    const { threads } = await alice.comments.threads({});
    assert.deepEqual(threads.map(thread => thread.id).sort(), [first.id, second.id].sort());
    assert.equal(threads.find(thread => thread.id === first.id).comments[0].body, "Please review");
    assert.equal(threads.find(thread => thread.id === second.id).anchor.quote, "Another passage");
    assert.deepEqual(failures, [["comments.thread-failed", "Notes/a.md"]]);
  } finally { model.threadModel = threadModel; }
});

test("a note with a heading inside a numbered step takes comments like any other note", async () => {
  const note = "# 步骤\n\n1. 准备环境\n\n   ### 说明\n\n   先装好依赖。\n\n2. 运行\n\n被评论的一段文字。\n", vault = sharedVault({ "Notes/a.md": note }), alice = device(vault);
  const from = note.indexOf("被评论"), { id } = await documentThread(alice, vault, { from, to: from + 9 });
  await alice.comments.refresh();
  assert.equal(alice.comments.location(id).quote, "被评论的一段文字。");
  assert.deepEqual((await alice.comments.threads({ path: "Notes/a.md" })).threads[0].anchor.headings, ["步骤"]);
});

test("a reviewer without page editing rights can explain a requested change and continue an existing discussion", async t => {
  const { openTaskStore, taskStoreOf } = require("../../orbit-core/collab/document-store");
  const { canEdit } = require("../permissions");
  const path = "Notes/a.md", frontmatter = { Owner: "alice", Author: ["alice"], Reviewer: ["carol"] };
  const raw = "---\nAuthor:\n  - alice\nOwner: alice\nReviewer:\n  - carol\n---\n> [!danger] Agent 撰写 · 待 carol 审阅\n\nThe price is 100.\n";
  const vault = sharedVault({ [path]: raw }), members = ["alice", "carol"].map(id => ({ id }));
  const node = device(vault, { actor: "carol", members }), { app, comments, workspace } = node, adapter = app.vault.adapter;
  app.metadataCache = { getFileCache: () => ({ frontmatter }), on: () => ({}) };
  adapter.append = async (file, text) => adapter.write(file, (vault.files.get(file) || "") + text);
  const close = openTaskStore(app, { actor: () => "alice", device: () => "alice-pc", isAdmin: () => false });
  t.after(close);
  const store = taskStoreOf(app);
  await store.whenReady();
  const from = raw.indexOf("The price"), span = { from, to: from + 17 }, thread = await documentThread(node, vault, span);
  const documentHash = md.digest(raw);
  const anchor = await comments.capture({ path, expectedHash: documentHash, from, to: from + 9 });
  for (const permission of ["owner", "participants"]) {
    await store.saveDocument(path, { permission }, { frontmatter });
    workspace.documentsChanged();
    const readCache = app.metadataCache.getFileCache;
    app.metadataCache.getFileCache = () => null;
    assert.equal(comments.canHint(thread.id), false, "the old editor list is not authority while the new page metadata is missing");
    app.metadataCache.getFileCache = readCache;
    assert.equal(comments.canHint(thread.id), false, "the new policy already applies before the scheduled scan");
    await assert.rejects(comments.changeRange(thread.id, anchor), /may edit/);
    assert.equal(await comments.persistHint(thread.id, { path, documentHash, from, to: from + 9, source: "mapped" }), false);
    await workspace.scan();
    assert.equal(workspace.documents.get(path).values.permission, permission);
    assert.equal(canEdit(workspace.documents.get(path), "carol"), false);
    assert.equal(comments.canWrite("document", thread.id), true);
    const post = await documentThread(node, vault, { ...span, text: "Please check the price." });
    assert.equal(post.values.owner, "carol");
    const reply = await comments.add({ topicKind: "document", topicId: thread.id, expectedParentHeads: thread.heads, ...comments.revision("document", thread.id), text: "Here is why." });
    assert.equal(reply.values.parentId, thread.id);
    assert.equal(comments.canHint(post.id), false);
  }
  assert.equal(vault.files.get(path), raw);
  assert.equal(vault.writes.includes(path), false);
});

async function rangeChange() {
  const vault = sharedVault(), members = [{ id: "alice" }, { id: "bob" }];
  const alice = device(vault, { members }), bob = device(vault, { members, actor: "bob" });
  const { id } = await documentThread(alice, vault), path = "Notes/a.md", raw = vault.files.get(path);
  await bob.journal.load(); await bob.workspace.scan(); await bob.comments.refresh();
  const documentHash = md.digest(raw), from = raw.indexOf("After");
  const anchor = await bob.comments.capture({ path, expectedHash: documentHash, from, to: from + 5 });
  const map = () => bob.comments.persistHint(id, { path, documentHash, from: 8, to: 23, source: "mapped" });
  return { vault, alice, bob, id, anchor, map };
}

for (const source of ["mapped", "selected"]) test(`a queued rewrite survives another device's automatic position but yields to a choice: ${source}`, async t => {
  const { createClock } = await import("../../orbit-testkit/clock.mjs");
  const clock = createClock();
  clock.install(t);
  t.after(() => clock.dispose());
  const { vault, alice, bob, id } = await rangeChange();
  const path = "Notes/a.md", original = vault.files.get(path), quote = "Wholly different words";
  const raw = original.replace("A selected passage", quote), from = raw.indexOf(quote);
  vault.put(path, raw);
  await bob.workspace.scan(); await bob.comments.refresh();
  assert.equal(bob.comments.location(id).status, "detached");
  bob.comments.noteMapped(id, { path, documentHash: md.digest(raw), from, to: from + quote.length });
  const change = source === "selected" ? { raw, from: raw.indexOf("After"), to: raw.indexOf("After") + 5 } : { raw: original, from: 7, to: 25 };
  const arriving = makeHint({ topicId: id, writer: "alice", device: "aaaaaaaa", source, anchor: bob.comments.comment(id).values.anchor, path, ...change });
  await bob.comments.hints.read(await alice.comments.hints.write(arriving));
  await clock.advance(2000);
  await bob.comments.refresh();
  assert.equal(vault.files.has(hintPath(id, "bob", bob.comments.deviceId())), source === "mapped");
  assert.equal(bob.comments.location(id).quote, source === "mapped" ? quote : "After");
});

for (const phase of ["read", "write", "remove"]) test(`a range chosen while a previous hint waits to ${phase} wins on disk and in the running session`, async t => {
  const { vault, bob, id, anchor, map } = await rangeChange();
  const { comments } = bob;
  if (phase === "remove") await map();
  const host = phase === "read" ? bob.app.vault : vault.adapter;
  const entered = Promise.withResolvers(), release = Promise.withResolvers();
  t.after(() => release.resolve());
  const run = host[phase];
  t.mock.method(host, phase, async (...args) => {
    entered.resolve();
    await release.promise;
    return run(...args);
  }, { times: 1 });
  const first = phase === "remove" ? comments.hints.remove(id, "bob", comments.deviceId()) : map();
  await entered.promise;
  const selected = comments.changeRange(id, anchor);
  await new Promise(resolve => setImmediate(resolve));
  release.resolve();
  await Promise.all([first, selected]);
  const disk = JSON.parse(vault.files.get(hintPath(id, "bob", comments.deviceId())) || "{}");
  assert.deepEqual([disk.source, disk.quote], ["selected", "After"]);
  await comments.refresh();
  assert.equal(comments.location(id).quote, "After");
});

test("a hint that waited through an account change is neither saved nor reported as a successful choice", async () => {
  for (const choice of [false, true]) {
    const { vault, bob, id, anchor, map } = await rangeChange();
    const read = bob.app.vault.read;
    bob.app.vault.read = async file => { bob.as("alice"); return read(file); };
    if (choice) await assert.rejects(bob.comments.changeRange(id, anchor));
    else assert.equal(await map(), false);
    assert.deepEqual(hintNames(vault, id), []);
  }
});

for (const resolved of [false, true]) test(`a member's choice made ${resolved ? "after" : "before"} resolution survives reopening on another device`, async () => {
  const { vault, alice, bob, id, anchor } = await rangeChange();
  const setResolved = async value => {
    const service = alice.comments;
    await service.resolve(id, value, { ...service.revision("document", id), expectedHeads: service.comment(id).heads });
    await bob.journal.load();
  };
  if (resolved) await setResolved(true);
  assert.equal(bob.comments.canChangeRange(id), true);
  assert.equal((await bob.comments.changeRange(id, anchor)).mode, "hint");
  if (!resolved) await setResolved(true);
  await bob.comments.cleanHints();
  assert.equal(hintNames(vault, id).length, 1);
  alice.comments.hints.reset(); await alice.comments.hints.load();
  await alice.comments.cleanHints();
  await setResolved(false);
  await alice.comments.refresh();
  assert.equal(alice.comments.location(id).quote, "After");
});

test("packing keeps a chosen range without loading the thread; automatic hints can be discarded", async () => {
  const { vault, bob, id, anchor } = await rangeChange();
  await bob.comments.changeRange(id, anchor);
  const own = bob.comments.deviceId(), selected = hintPath(id, "bob", own);
  await bob.comments.hints.write(hintFor(vault, bob.comments.comment(id), { writer: "alice", device: "aaaaaaaa", at: new Date(Date.now() - 31 * 864e5).toISOString() }));
  const packed = device(vault, { actor: "bob" });
  packed.comments.device = own;
  await packed.comments.hints.load();
  packed.journal.isCold = (kind, key) => kind === "comment" && key === id;
  let reads = 0;
  packed.journal.get = () => { reads++; return null; };
  await packed.comments.cleanHints();
  assert.equal(reads, 0);
  assert.deepEqual(hintNames(vault, id), [selected]);
});

const recordsOf = (vault, id) => [...vault.files.keys()].filter(file => /\/(events|packs)\//.test(file) && vault.files.get(file).includes(id));
const byNewerBuild = raw => { const event = JSON.parse(raw); return JSON.stringify({ ...event, patch: { ...event.patch, mood: "from a newer build" } }); };
async function chosenLongAgo({ packed = false } = {}) {
  const { vault, alice, bob, id, anchor } = await rangeChange();
  await bob.comments.changeRange(id, anchor);
  const selected = hintPath(id, "bob", bob.comments.deviceId());
  vault.files.set(selected, JSON.stringify({ ...JSON.parse(vault.files.get(selected)), at: new Date(Date.now() - 31 * 864e5).toISOString() }));
  if (packed) {
    await alice.journal.mutate("comment", id, { resolved: true });
    assert.equal((await alice.journal.compact({ now: Date.now() + 40 * 864e5, force: true })).packs.length, 1);
  }
  return { vault, id, selected };
}

for (const [reason, packed, damage] of [
  ["a newer build wrote it", false, byNewerBuild],
  ["a crash cut its file", false, raw => raw.slice(0, 120)],
  ["a crash left its file empty", false, () => ""],
  ["a crash cut the pack that holds it", true, raw => raw.slice(0, 120)],
  ["a pull could not write the pack that holds it yet", true, () => null],
]) test("the range a member chose for a comment stays for everybody while a device cannot see the comment: " + reason, async () => {
  const { vault, id, selected } = await chosenLongAgo({ packed });
  for (const file of recordsOf(vault, id)) {
    const left = damage(vault.files.get(file));
    if (left === null) vault.externalRemove(file); else vault.files.set(file, left);
  }
  const other = device(vault, { actor: "alice" });
  await other.journal.load();
  await other.workspace.scan();
  await other.comments.hints.load();
  assert.deepEqual([other.journal.get("comment", id), other.comments.healthy()], [null, true], "the device works and does not see the comment");
  await other.comments.cleanHints();
  assert.deepEqual(hintNames(vault, id), [selected]);
});

for (const [reason, conflicted] of [["the file that moved the comment there is damaged", false], ["the comment was moved to two places at once", true]]) {
  for (const actor of ["alice", "bob"]) test("the range a member chose stays on the device of " + actor + " while it is unclear which passage the comment is about: " + reason, async t => {
    const written = Date.now(), { vault, alice, bob, id } = await rangeChange(), raw = vault.files.get("Notes/a.md");
    const passage = (node, from, to) => node.comments.capture({ path: "Notes/a.md", expectedHash: md.digest(raw), from, to });
    await alice.comments.changeRange(id, await passage(alice, 7, 17));
    const [file] = recordsOf(vault, id).filter(path => JSON.parse(vault.files.get(path)).parents.length), moved = JSON.parse(vault.files.get(file));
    await bob.journal.load();
    await bob.comments.changeRange(id, await passage(bob, 0, 6));
    const selected = hintPath(id, "bob", bob.comments.deviceId()), twin = randomUUID();
    if (conflicted) vault.put(file.replace(moved.id, twin), JSON.stringify({ ...moved, id: twin, patch: { ...moved.patch, anchor: await passage(alice, 18, 25) } })); else vault.files.set(file, "");
    t.mock.method(Date, "now", () => written + 31 * 864e5);
    const node = device(vault, { actor, members: [{ id: "alice" }, { id: "bob" }] });
    if (actor === "bob") node.comments.device = bob.comments.deviceId();
    await node.journal.load(); await node.workspace.scan(); await node.comments.hints.load();
    assert.equal(Boolean(node.journal.get("comment", id).conflicts.anchor), conflicted);
    await node.comments.cleanHints();
    assert.deepEqual(hintNames(vault, id), [selected]);
  });
}

test("a device never deletes another device's hint for a thread that its own journal has not loaded yet", async () => {
  const vault = sharedVault(), alice = device(vault);
  const root = await documentThread(alice, vault);
  await alice.comments.hints.write(hintFor(vault, root, { writer: "alice", device: "aaaaaaaa" }));
  const bob = device(vault, { actor: "bob" });
  await bob.workspace.scan();
  await bob.comments.hints.load();
  assert.equal(bob.comments.hints.get(root.id).length, 1);
  await bob.comments.cleanHints();
  assert.deepEqual(hintNames(vault, root.id), [hintPath(root.id, "alice", "aaaaaaaa")]);
});

async function pageWithChoices(t) {
  const path = "Notes/a.md", raw = "---\nOwner: alice\n---\nOriginal\nFirst choice\nSecond choice\n";
  const vault = sharedVault({ [path]: raw }), alice = device(vault, { members: ["alice", "bob", "carol"].map(id => ({ id })) });
  const policy = { state: "ready", revision: "", permission: "team", editors: [] };
  t.after(require("../../orbit-core/runtime/shared").registerShared(alice.app, "taskStore", {
    get state() { return policy.state; },
    read: (name, facts) => ({ ...facts, ...policy }),
  }));
  const span = quote => ({ from: raw.indexOf(quote), to: raw.indexOf(quote) + quote.length });
  const { id, values: { anchor } } = await documentThread(alice, vault, span("Original"));
  const { comments, workspace } = alice, at = Date.now();
  const choose = (writer, device, quote, offset) => comments.hints.write(makeHint({
    topicId: id, writer, device, source: "selected", anchor, path, raw, ...span(quote), at: new Date(at + offset).toISOString(),
  }));
  await choose("bob", "aaaaaaaa", "First choice", 0);
  const later = () => choose("carol", "bbbbbbbb", "Second choice", 1);
  const scan = async () => { workspace.documentsChanged([path]); await workspace.scan(); await comments.refresh(); };
  return { vault, comments, id, policy, later, scan, first: hintPath(id, "bob", "aaaaaaaa") };
}

test("a provider without a policy revision check cannot erase or overwrite a shared choice during an upgrade", async t => {
  const { comments, id, vault, first, later } = await pageWithChoices(t);
  await later();
  comments.workspace.documentPolicyCurrent = undefined;
  await comments.cleanHints();
  await comments.refresh();
  assert.ok(vault.files.has(first));
  assert.equal(comments.canChangeRange(id), false);
  assert.equal(comments.location(id).quote, "Original");
  delete comments.workspace.documentPolicyCurrent;
  await comments.refresh();
  await comments.refresh();
  assert.equal(comments.location(id).quote, "Second choice");
});

test("a queued comment position cannot be saved after the page policy changes ahead of the index", async t => {
  const { vault, bob, id, map } = await rangeChange();
  const policy = { state: "ready", revision: "", permission: "team" };
  t.after(require("../../orbit-core/runtime/shared").registerShared(bob.app, "taskStore", { read: () => policy }));
  const read = bob.app.vault.read;
  bob.app.vault.read = file => {
    Object.assign(policy, { revision: "restricted", permission: "owner" });
    return read(file);
  };
  assert.equal(await map(), false);
  assert.equal(hintNames(vault, id).length, 0);
});

test("cached comment positions follow page rights even when neither the note nor the roster changes", async t => {
  const { comments, id, policy, scan } = await pageWithChoices(t);
  await comments.refresh();
  assert.equal(comments.location(id).quote, "First choice");
  Object.assign(policy, { permission: "owner", revision: "owner" });
  await scan();
  assert.equal(comments.location(id).quote, "Original");
  Object.assign(policy, { permission: "participants", editors: ["bob"], revision: "bob" });
  await scan();
  assert.equal(comments.location(id).quote, "First choice");
});

for (const phase of ["loading", "outdated", "removing"]) test("a newer choice cannot erase the only eligible range while page rights are " + phase, async t => {
  const { comments, id, policy, scan, vault, first, later } = await pageWithChoices(t);
  await later();
  const restrict = () => Object.assign(policy, { state: "ready", permission: "participants", editors: ["bob"], revision: "bob" });
  if (phase === "loading") policy.state = "loading";
  if (phase === "outdated") restrict();
  if (phase === "removing") {
    const exists = vault.adapter.exists;
    t.mock.method(vault.adapter, "exists", async path => { if (path === first && !policy.revision) restrict(); return exists(path); });
  }
  await comments.cleanHints();
  assert.ok(vault.files.has(first));
  restrict();
  await scan();
  assert.equal(comments.location(id).quote, "First choice");
  Object.assign(policy, { permission: "team", revision: "all" });
  await scan();
  await comments.cleanHints();
  await comments.refresh();
  assert.equal(comments.location(id).quote, "Second choice");
  assert.ok(!vault.files.has(first), "the newer choice now counts");
});

test("a later selection from a former editor cannot retire a current editor's shared choice", async () => {
  for (const members of [[{ id: "alice" }, { id: "bob" }], []]) {
    const path = "Notes/a.md", raw = "开头。\n\n最初的段落。\n\n有效的选择。\n\n已离开团队的选择。\n\n结尾。\n";
    const vault = sharedVault({ [path]: raw }), alice = device(vault, { members }), span = quote => ({ from: raw.indexOf(quote), to: raw.indexOf(quote) + quote.length });
    const { id, values: { anchor } } = await documentThread(alice, vault, span("最初的段落。")), now = Date.now();
    for (const [writer, quote, deviceId, at] of [["bob", "有效的选择。", "12345678", now], ["carol", "已离开团队的选择。", "abababab", now + 1]]) {
      await alice.comments.hints.write(makeHint({ topicId: id, writer, device: deviceId, source: "selected", anchor, path, raw, ...span(quote), at: new Date(at).toISOString() }));
    }
    await alice.comments.cleanHints();
    assert.ok(vault.files.has(hintPath(id, "bob", "12345678")));
    if (!members.length) members.push({ id: "alice" }, { id: "bob" });
    await alice.comments.refresh();
    assert.equal(alice.comments.location(id).quote, "有效的选择。");
  }
});

test("a device deletes another device's hint only when the hint predates the anchor revision this device holds", async () => {
  const vault = sharedVault(), alice = device(vault);
  const root = await documentThread(alice, vault);
  const createdAt = Date.parse(root.history[0].at);
  const unknownRevision = { ...root.values.anchor, from: 8, quote: root.values.anchor.quote.slice(1) };
  assert.notEqual(anchorHash(unknownRevision), anchorHash(root.values.anchor));
  const before = new Date(createdAt - 60000).toISOString(), after = new Date(createdAt + 60000).toISOString();
  await alice.comments.hints.write(hintFor(vault, root, { writer: "alice", device: "aaaaaaaa", anchor: unknownRevision, at: before }));
  await alice.comments.hints.write(hintFor(vault, root, { writer: "carol", device: "cccccccc", anchor: unknownRevision, at: after }));
  const bob = device(vault, { actor: "bob" });
  await bob.journal.load();
  await bob.workspace.scan();
  await bob.comments.hints.load();
  await bob.comments.cleanHints();
  assert.deepEqual(hintNames(vault, root.id), [hintPath(root.id, "carol", "cccccccc")]);
});

test("a device deletes the hints written before a deletion receipt that hides their thread once its undo window closed, and keeps later ones", async () => {
  const vault = sharedVault(), alice = device(vault);
  const root = await documentThread(alice, vault);
  await alice.comments.hints.write(hintFor(vault, root, { writer: "carol", device: "cccccccc", at: new Date(Date.now() - 120000).toISOString() }));
  await alice.comments.hints.write(hintFor(vault, root, { writer: "dave", device: "dddddddd", at: new Date(Date.now() - 1000).toISOString() }));
  const bob = device(vault, { actor: "bob" });
  await bob.journal.load();
  bob.journal.hidden = (kind, id) => (kind === "comment" && id === root.id ? { receipt: "r1", actor: "alice", at: new Date(Date.now() - 60000).toISOString() } : null);
  bob.journal.list = () => [];
  await bob.comments.hints.load();
  const outdated = hintPath(root.id, "carol", "cccccccc"), text = vault.files.get(outdated);
  await bob.comments.cleanHints();
  assert.deepEqual(hintNames(vault, root.id), [hintPath(root.id, "dave", "dddddddd")]);
  const { storeRemovals } = require("../../orbit-core/collab/store-removals");
  assert.deepEqual([...storeRemovals(bob.app).explained(new Map([[outdated, text]]))], [outdated], "and writes down what it deleted");
});

test("the comment listing keeps its comments revision while only other kinds change, and builds no signature unless asked", async () => {
  const vault = sharedVault(), alice = device(vault);
  const root = await documentThread(alice, vault);
  const first = alice.comments.index();
  assert.equal(Object.getOwnPropertyDescriptor(first, "signature").get !== undefined, true);
  await alice.journal.mutate("task", "11111111-1111-4111-8111-111111111111", { title: "Unrelated", status: "todo", priority: "none", rank: 1, parentId: "", permission: "team", labels: [], blockedBy: [], assignee: "" }).catch(() => null);
  const second = alice.comments.index();
  assert.equal(second.commentsRevision, first.commentsRevision);
  await alice.comments.add({ topicKind: "document", topicId: root.id, text: "Reply", parentId: root.id, ...alice.comments.revision("document", root.id), expectedParentHeads: root.heads });
  const third = alice.comments.index();
  assert.equal(third.commentsRevision, first.commentsRevision + 1);
  assert.match(third.signature, new RegExp(root.id));
});

test("a path query locates only the threads that can be on that note", async () => {
  const vault = twoNotes(), alice = device(vault);
  const first = await documentThread(alice, vault, { filePath: "Notes/a.md" });
  const second = await documentThread(alice, vault, { filePath: "Notes/b.md", from: 6, to: 21 });
  await alice.comments.refresh();
  const asked = [], location = alice.comments.location.bind(alice.comments);
  alice.comments.location = id => { asked.push(id); return location(id); };
  const topics = alice.comments.query({ path: "Notes/b.md" });
  assert.deepEqual(topics.map(topic => topic.id), [second.id]);
  assert.deepEqual(asked, [second.id]);
  assert.ok(first.id);
});

test("location answers share one frozen view per resolved place instead of copying it on every read", async () => {
  const vault = sharedVault(), alice = device(vault);
  const root = await documentThread(alice, vault);
  await alice.comments.refresh();
  const one = alice.comments.location(root.id), two = alice.comments.location(root.id);
  assert.equal(one.status, "attached");
  assert.equal(one, two);
  assert.equal(Object.isFrozen(one), true);
});

test("a reply to a document thread reads and hashes its note twice, not three times", async () => {
  const vault = sharedVault(), alice = device(vault);
  const root = await documentThread(alice, vault);
  await alice.comments.refresh();
  vault.reads.length = 0;
  await alice.comments.add({ topicKind: "document", topicId: root.id, parentId: root.id, text: "Reply", ...alice.comments.revision("document", root.id), expectedParentHeads: root.heads });
  assert.equal(vault.reads.filter(file => file === "Notes/a.md").length, 2);
});

test("a comment is written once under the ID its caller chose, as a new thread and as a reply", async () => {
  const vault = sharedVault(), alice = device(vault), [threadId, replyId] = [randomUUID(), randomUUID()];
  await alice.workspace.scan();
  const anchor = await alice.comments.capture({ path: "Notes/a.md", expectedHash: md.digest(vault.files.get("Notes/a.md")), from: 7, to: 25 });
  const begin = () => alice.comments.add({ id: threadId, topicKind: "document", anchor, text: "Begun once", expectedSourceHash: anchor.documentHash, expectedTopicHeads: [] });
  const root = await begin();
  assert.deepEqual([root.id, root.values.documentId], [threadId, threadId]);
  const answer = () => alice.comments.add({ id: replyId, topicKind: "document", topicId: root.id, parentId: root.id, text: "Answered once", ...alice.comments.revision("document", root.id), expectedParentHeads: root.heads });
  assert.equal((await answer()).id, replyId);
  await assert.rejects(begin(), /changed/);
  await assert.rejects(answer(), /changed/);
  await assert.rejects(alice.comments.add({ id: "not-an-id", topicKind: "document", topicId: root.id, parentId: root.id, text: "Refused", ...alice.comments.revision("document", root.id), expectedParentHeads: root.heads }), /ID/);
  assert.deepEqual(alice.journal.list("comment").map(comment => comment.values.text).sort(), ["Answered once", "Begun once"]);
});

test("confirming a changed passage takes two matching refreshes at least five seconds apart", async t => {
  const clock = createClock();
  clock.install(t);
  const path = "Notes/a.md", passage = "A passage of some length that will be edited inside.";
  const note = "Intro line.\n\n" + passage + "\n\nOutro line.\n";
  const vault = sharedVault({ [path]: note }), alice = device(vault, { members: [{ id: "alice" }] });
  const from = note.indexOf(passage), { id } = await documentThread(alice, vault, { from, to: from + passage.length });
  const change = async word => {
    vault.put(path, note.replace("some", word));
    await alice.workspace.scan();
    await alice.comments.refresh();
    await alice.comments.refresh();
  };
  await change("a certain");
  await clock.advance(4900);
  assert.equal(hintNames(vault, id).length, 0);
  await change("a different");
  await clock.advance(4999);
  await alice.comments.refresh();
  await clock.advance(0);
  assert.equal(hintNames(vault, id).length, 0);
  await clock.advance(151);
  const hints = alice.comments.hints.get(id);
  assert.deepEqual(hints.map(h => [h.source, h.quote]), [["confirmed", passage.replace("some", "a different")]]);
});

test("a failed automatic position write reaches diagnostics with its topic and no passage text", async t => {
  const clock = createClock();
  clock.install(t);
  const vault = sharedVault(), alice = device(vault), { id } = await documentThread(alice, vault);
  const errors = [], path = "Notes/a.md", write = vault.adapter.write;
  alice.comments.logger = { error: (event, error, data) => errors.push([event, error.message, data]), perf() {}, dispose() {} };
  vault.adapter.write = async (file, text) => {
    if (file.includes("/anchors/")) throw new Error("ENOSPC");
    return write(file, text);
  };
  alice.comments.noteMapped(id, { path, documentHash: md.digest(vault.files.get(path)), from: 8, to: 23 });
  await clock.advance(2000);
  assert.deepEqual(errors, [["comments.hints-write-failed", "ENOSPC", { topicId: id }]]);
  assert.equal(hintNames(vault, id).length, 0);
});

test("a held reply can arrive after the first lookup, with one read at a time and at most three tries", async t => {
  const clock = createClock();
  clock.install(t);
  const vault = sharedVault(), alice = device(vault), root = await documentThread(alice, vault);
  const id = randomUUID(), missing = randomUUID(), file = "replies/late.json", lost = "replies/lost.json";
  const held = (key, path) => ({ kind: "comment", id: key, key: "comment/" + key, hold: "newer", paths: [path] });
  vault.put("replies/edit.json", JSON.stringify({ entity: "comment", entityId: id, patch: { text: "later edit" } }));
  alice.journal.held = () => ({ records: [{ ...held(id, file), paths: [file, "replies/edit.json"] }, held(missing, lost)] });
  const lookup = () => alice.comments.heldIn("document", root.id);
  const reads = path => vault.reads.filter(p => p === path).length;
  lookup(); lookup();
  await clock.settle();
  assert.deepEqual([reads(file), reads(lost)], [1, 1]);
  vault.put(file, JSON.stringify({ entity: "comment", entityId: id, actor: "bob", patch: { documentId: root.id, parentId: root.id } }));
  for (let i = 0; i < 5; i++) { lookup(); await clock.settle(); }
  assert.deepEqual(lookup().map(r => [r.id, r.parentId, r.actor]), [[id, root.id, "bob"]]);
  assert.deepEqual([reads(file), reads(lost)], [2, 3]);
});

test("hint cleanup runs again only when hints, comments or a time boundary changed", async () => {
  const vault = sharedVault(), alice = device(vault);
  await documentThread(alice, vault);
  let passes = 0;
  const known = alice.comments.knownDevices.bind(alice.comments);
  alice.comments.knownDevices = () => { passes++; return known(); };
  await alice.comments.cleanHints();
  await alice.comments.cleanHints();
  await alice.comments.cleanHints();
  assert.equal(passes, 1);
  await alice.comments.hints.write(makeHint({ topicId: alice.comments.index().roots[0].id, writer: "alice", device: "aaaaaaaa", anchor: alice.comments.index().roots[0].values.anchor, path: "Notes/a.md", raw: vault.files.get("Notes/a.md"), from: 7, to: 25 }));
  await alice.comments.cleanHints();
  assert.equal(passes, 2);
});

test("after another device removed this device's own hint, the same hint is written again only after a back-off", async t => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.parse("2026-11-22T10:00:00.000Z") });
  const vault = sharedVault(), alice = device(vault);
  const root = await documentThread(alice, vault);
  alice.comments.start();
  const own = alice.comments.deviceId();
  await alice.comments.hints.write(hintFor(vault, root, { writer: "alice", device: own, from: 8, to: 25 }));
  vault.externalRemove(hintPath(root.id, "alice", own));
  assert.equal(alice.comments.hints.get(root.id).length, 0);
  const writes = [];
  alice.comments.persistHint = async (topicId, target) => { writes.push([topicId, target.from, Date.now()]); return true; };
  alice.comments.noteMapped(root.id, { path: "Notes/a.md", documentHash: md.digest(vault.files.get("Notes/a.md")), from: 8, to: 25 });
  t.mock.timers.tick(5000);
  assert.equal(writes.length, 0);
  t.mock.timers.tick(60000);
  assert.equal(writes.length, 1);
  alice.comments.dispose();
});

test("comment locations come from this device's cache at start, so the first pass reads no unchanged note", async () => {
  const vault = twoNotes(), alice = device(vault);
  const first = await documentThread(alice, vault, { filePath: "Notes/a.md" });
  const second = await documentThread(alice, vault, { filePath: "Notes/b.md", from: 6, to: 21 });
  alice.comments.start();
  await alice.comments.refresh();
  await alice.comments.locationCacheHandle.flush();
  alice.comments.dispose();
  const again = alice.plugin.commentsService = new CommentsService(alice.plugin);
  vault.reads.length = 0;
  again.start();
  const pass = again.refresh();
  await again.locationCacheRead;
  assert.equal(again.location(first.id).status, "attached");
  assert.equal(again.location(second.id).from, 6);
  await pass;
  assert.deepEqual(vault.reads.filter(file => file.startsWith("Notes/")), []);
  again.dispose();
});

test("a pass that runs before Identity read its journal keeps this device's cached comment places and their device file", async () => {
  const vault = sharedVault(), alice = device(vault);
  const root = await documentThread(alice, vault);
  alice.comments.start();
  await alice.comments.refresh();
  await alice.comments.locationCacheHandle.flush();
  alice.comments.dispose();
  const loaded = alice.plugin.journal;
  alice.plugin.journal = { list: () => [], get: () => null, errors: () => [], revision: () => 0 };
  alice.plugin.extension = { ready: false };
  const again = alice.plugin.commentsService = new CommentsService(alice.plugin);
  again.start();
  await again.refresh();
  assert.equal(again.locations.get(root.id)?.status, "attached", "the cached place stays while the journal is unread");
  alice.plugin.journal = loaded;
  alice.plugin.extension.ready = true;
  vault.reads.length = 0;
  await again.refresh();
  assert.equal(again.location(root.id).status, "attached");
  assert.deepEqual(vault.reads.filter(file => file.startsWith("Notes/")), [], "the first pass after the journal reads no unchanged note");
  again.dispose();
});

test("sourceText answers the saved text that the last pass read for a note on screen, and nothing for a note off screen", async () => {
  const vault = twoNotes(), alice = device(vault, { visible: ["Notes/b.md"] });
  await documentThread(alice, vault, { filePath: "Notes/a.md" });
  await documentThread(alice, vault, { filePath: "Notes/b.md", from: 6, to: 21 });
  alice.comments.locations.clear();
  await alice.comments.refresh();
  const raw = vault.files.get("Notes/b.md");
  assert.deepEqual(alice.comments.sourceText("Notes/b.md"), { hash: md.digest(raw), text: raw.replace(/\r\n/g, "\n") });
  assert.equal(alice.comments.sourceText("Notes/a.md"), null);
  alice.comments.dispose();
  assert.equal(alice.comments.sourceText("Notes/b.md"), null);
});

test("the threads of notes on screen resolve and publish before any other note is read", async () => {
  const vault = twoNotes(), alice = device(vault, { visible: ["Notes/b.md"] });
  const first = await documentThread(alice, vault, { filePath: "Notes/a.md" });
  const second = await documentThread(alice, vault, { filePath: "Notes/b.md", from: 6, to: 21 });
  alice.comments.locations.clear(); vault.reads.length = 0;
  let firstPublish = null;
  alice.workspaceEvents.on("orbit-comments:changed", () => {
    firstPublish ??= { a: alice.comments.location(first.id).status, b: alice.comments.location(second.id).status, reads: vault.reads.filter(file => file.startsWith("Notes/")) };
  });
  await alice.comments.refresh();
  assert.deepEqual(vault.reads.filter(file => file.startsWith("Notes/")), ["Notes/b.md", "Notes/a.md"]);
  assert.deepEqual(firstPublish, { a: "pending", b: "attached", reads: ["Notes/b.md"] });
  assert.deepEqual(alice.comments.topicsOn("Notes/a.md"), [first.id]);
});

test("a topic query never loads packed tasks or decisions to name their discussions", async () => {
  const vault = sharedVault(), alice = device(vault);
  const taskId = "22222222-2222-4222-8222-222222222222";
  const packed = { id: "33333333-3333-4333-8333-333333333333", values: { owner: "alice", taskId, decisionId: "", documentId: "", parentId: "", text: "On a packed task", deleted: false }, heads: ["h"], conflicts: {}, history: [{ at: "2026-11-01T00:00:00.000Z" }] };
  alice.journal.list = kind => (kind === "comment" ? [packed] : []);
  const asked = [];
  alice.plugin.api.isCold = (kind, id) => kind === "task" && id === taskId;
  alice.plugin.api.get = (kind, id) => { asked.push([kind, id]); return null; };
  alice.comments.query({});
  assert.deepEqual(asked, []);
});

test("repeated topic queries with the same filters reuse one listing until a change arrives", async () => {
  const vault = sharedVault(), alice = device(vault);
  const root = await documentThread(alice, vault);
  await alice.comments.refresh();
  let located = 0;
  const location = alice.comments.location.bind(alice.comments);
  alice.comments.location = id => { located++; return location(id); };
  const first = alice.comments.query({});
  const second = alice.comments.query({});
  assert.equal(located, 1);
  assert.notEqual(first, second);
  assert.deepEqual(second.map(topic => topic.id), [root.id]);
  alice.comments.query({ member: "@me" });
  assert.equal(located, 2);
  alice.comments.schedule();
  alice.comments.query({});
  assert.equal(located, 3);
  alice.comments.dispose();
});

test("the admin role check never throws, also while Identity's admin lookup fails", () => {
  const { adminAccess, adminsOf } = require("../../orbit-core/comments/comment-topics");
  const failing = { getActor: () => "alice", isAdmin: () => { throw new Error("reloading"); }, admins: () => { throw new Error("reloading"); } };
  assert.deepEqual(adminAccess(failing), { admin: false });
  assert.deepEqual(adminsOf(failing), []);
  assert.deepEqual(adminAccess({ getActor: () => "alice", isAdmin: login => login === "alice" }), { admin: true });
  assert.deepEqual(adminAccess(null, "alice"), { admin: false });
});

test("a hint folder that cannot be read is reported to diagnostics and read again on the next refresh", async () => {
  const vault = sharedVault(), alice = device(vault);
  const root = await documentThread(alice, vault);
  await alice.comments.hints.write(hintFor(vault, root, { writer: "carol", device: "cccccccc" }));
  const bob = device(vault, { actor: "bob" });
  await bob.journal.load(); await bob.workspace.scan();
  const failures = [];
  bob.comments.logger = { error: event => failures.push(event), perf() {}, dispose() {} };
  const list = vault.adapter.list;
  vault.adapter.list = async () => { throw new Error("EACCES"); };
  await bob.comments.hints.load();
  assert.deepEqual(failures, ["comments.hints-load-failed"]);
  assert.equal(bob.comments.hints.get(root.id).length, 0);
  vault.adapter.list = list;
  await bob.comments.refresh();
  await bob.comments.hints.loading;
  assert.equal(bob.comments.hints.get(root.id).length, 1);
});

test("the location cache is read once the member is known, also when the first refresh ran before", async () => {
  const vault = sharedVault(), alice = device(vault);
  const root = await documentThread(alice, vault);
  alice.comments.start();
  await alice.comments.refresh();
  await alice.comments.locationCacheHandle.flush();
  alice.comments.dispose();
  const again = alice.plugin.commentsService = new CommentsService(alice.plugin);
  alice.as("");
  again.start();
  await again.refresh();
  assert.equal(again.locationCacheRead, null);
  alice.as("alice");
  again.locations.clear();
  const pass = again.refresh();
  await again.locationCacheRead;
  assert.equal(again.location(root.id).status, "attached");
  await pass;
  again.dispose();
});

test("a cached location with impossible offsets is never served", async () => {
  const vault = sharedVault(), alice = device(vault);
  const root = await documentThread(alice, vault);
  alice.comments.start();
  await alice.comments.refresh();
  const good = alice.comments.locations.get(root.id);
  alice.comments.locationCacheHandle.write({ entries: [[root.id, { ...good, from: 40, to: -3 }]] });
  await alice.comments.locationCacheHandle.flush();
  alice.comments.dispose();
  const again = alice.plugin.commentsService = new CommentsService(alice.plugin);
  again.start();
  again.locationCacheRead = again.readLocationCache();
  await again.locationCacheRead;
  assert.equal(again.locations.has(root.id), false);
  assert.equal(again.location(root.id).status, "pending");
  again.dispose();
});
