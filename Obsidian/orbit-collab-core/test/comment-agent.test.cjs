"use strict";
const { afterEach, test } = require("node:test");
const assert = require("node:assert/strict");
const md = require("../markdown");
const { envelope } = require("../../orbit-core/collab/core-constants");
const { eventPath } = require("../../orbit-core/collab/core-constants");
const { requestError } = require("../../orbit-core/runtime/request-errors");
const { sharedVault, device, disposeDevices } = require("./comment-service-fixture.cjs");

afterEach(() => disposeDevices());

const AGENT = { harness: "Claude Code", model: "Opus 5.5" };
const PLAN = "# Plan\nWe ship on Friday.\n\n## Risks\nThe build may slip.\n\n## Notes\nfoo one\nfoo two\nfoo three\nfoo four\nfoo five\n";
const eventFileOf = (vault, event) => [...vault.files.keys()].find(file => file.endsWith(`/${event.id}.json`));
const OLD_ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
function olderBuildThread(vault, anchor, at = "2026-12-01T09:00:00.000Z") {
  const event = { schema: 1, id: "12345678-1234-4234-8234-123456789abc", entity: "comment", entityId: OLD_ID, actor: "alice", at, parents: [],
    patch: { owner: "alice", taskId: "", decisionId: "", documentId: OLD_ID, parentId: "", anchor, text: "written by an older build", deleted: false, resolved: false } };
  envelope(event);
  const raw = `${JSON.stringify(event, null, 2)}\n`;
  vault.put(eventPath(event), raw);
  return { event, raw };
}
function concurrent(base, patch, actor = "alice", at = new Date().toISOString()) {
  const event = { schema: 1, id: require("node:crypto").randomUUID(), entity: "comment", entityId: base.entityId, actor, at, parents: [base.id], patch };
  envelope(event);
  return event;
}
async function rewrite(node, vault, path, raw) { vault.put(path, raw); await node.workspace.scan(); await node.comments.refresh(); }

test("an agent's thread carries its authors, its agent, the version it was written on and its range in the record itself", async () => {
  const vault = sharedVault({ "Notes/plan.md": PLAN }), alice = device(vault);
  await alice.workspace.scan();
  const thread = await alice.comments.post({ path: "Notes/plan.md", selector: { quote: "The build may slip." }, text: "Add a fallback date.", agent: AGENT });
  assert.equal(thread.comments[0].author, "alice");
  assert.deepEqual(thread.comments[0].agent, AGENT);
  assert.deepEqual([thread.anchor.mode, thread.anchor.status, thread.anchor.startLine, thread.anchor.endLine, thread.anchor.block], ["text", "attached", 5, 5, "paragraph"]);
  assert.deepEqual(thread.anchor.headings, ["Plan", "Risks"]);
  assert.equal(thread.anchor.quote, "The build may slip.");
  const origin = thread.comments[0].origin;
  assert.deepEqual([origin.recorded, origin.state, origin.quote, origin.startLine, origin.version.hash], [true, "range", "The build may slip.", 5, md.digest(PLAN)]);
  assert.match(origin.version.blob, /^[0-9a-f]{40}$/);
  const genesis = alice.journal.get("comment", thread.id).history[0];
  const event = JSON.parse(vault.files.get(eventFileOf(vault, genesis)));
  assert.doesNotThrow(() => envelope(event));
  assert.deepEqual(Object.keys(event.patch).sort(), ["agent", "anchor", "authors", "decisionId", "deleted", "documentId", "origin", "owner", "parentId", "range", "resolved", "taskId", "text"]);
  assert.deepEqual([event.patch.authors, event.patch.agent, event.patch.range.mode, event.patch.origin.quote], [["agent", "alice"], AGENT, "text", "The build may slip."]);
  assert.deepEqual(thread.comments[0].authors, ["agent", "alice"]);
  assert.equal([...vault.files.keys()].some(file => file.includes("provenance")), false);
});

test("a selector that matches several places or none is refused with its candidates, never guessed", async () => {
  const vault = sharedVault({ "Notes/plan.md": PLAN }), alice = device(vault);
  await alice.workspace.scan();
  await assert.rejects(alice.comments.post({ path: "Notes/plan.md", selector: { quote: "foo" }, text: "x", agent: AGENT }), error => {
    assert.equal(error.code, "ORBIT_COMMENT_SELECTOR_AMBIGUOUS");
    const candidates = JSON.parse(error.message.slice(error.message.indexOf("Candidates: ") + 12));
    assert.deepEqual(candidates.map(item => item.line), [8, 9, 10, 11, 12]);
    return true;
  });
  await assert.rejects(alice.comments.post({ path: "Notes/plan.md", selector: { quote: "absent text" }, text: "x", agent: AGENT }), { code: "ORBIT_COMMENT_SELECTOR_NOT_FOUND" });
  await assert.rejects(alice.comments.post({ path: "Notes/plan.md", selector: { quote: "foo", occurrence: 6 }, text: "x", agent: AGENT }), { code: "ORBIT_COMMENT_SELECTOR_NOT_FOUND" });
  const third = await alice.comments.post({ path: "Notes/plan.md", selector: { quote: "foo", occurrence: 3 }, text: "third", agent: AGENT });
  assert.equal(third.anchor.startLine, 10);
  const fourth = await alice.comments.post({ path: "Notes/plan.md", selector: { quote: "foo", suffix: " four" }, text: "fourth", agent: AGENT });
  assert.equal(fourth.anchor.startLine, 11);
  assert.equal(alice.comments.index().roots.length, 2);
});

test("agent writes need a valid agent; the older comment.add keeps working without one", async () => {
  const vault = sharedVault({ "Notes/plan.md": PLAN }), alice = device(vault);
  await alice.workspace.scan();
  await assert.rejects(alice.comments.post({ path: "Notes/plan.md", selector: { quote: "We ship on Friday." }, text: "x", agent: AGENT, authors: ["agent", "bob"] }), { code: "INVALID_ARGUMENT" });
  await assert.rejects(alice.comments.post({ path: "Notes/plan.md", selector: { quote: "We ship on Friday." }, text: "x", agent: AGENT, actor: "bob" }), { code: "INVALID_ARGUMENT" });
  for (const agent of [undefined, null, { harness: "Claude Code" }, { harness: "Claude\nCode", model: "Opus" }, { harness: "@Claude", model: "Opus" }]) {
    await assert.rejects(alice.comments.post({ path: "Notes/plan.md", selector: { quote: "We ship on Friday." }, text: "x", agent }), { code: "INVALID_ARGUMENT" });
  }
  const anchor = await alice.comments.capture({ path: "Notes/plan.md", expectedHash: md.digest(PLAN), from: PLAN.indexOf("We ship"), to: PLAN.indexOf("We ship") + 18 });
  const human = await alice.comments.add({ topicKind: "document", anchor, text: "by hand", expectedSourceHash: anchor.documentHash });
  const thread = await alice.comments.thread(human.id);
  assert.equal(thread.comments[0].agent, null);
  assert.deepEqual(thread.comments[0].authors, ["alice"]);
  assert.equal(thread.comments[0].origin.recorded, true);
  await assert.rejects(alice.comments.reply({ threadId: human.id, text: "x", expectedHeads: thread.heads }), { code: "INVALID_ARGUMENT" });
  await assert.rejects(alice.comments.setState({ id: human.id, resolved: true, expectedHeads: thread.heads }), { code: "INVALID_ARGUMENT" });
});

test("a reply written three versions later records the version and the passage it answered", async () => {
  const vault = sharedVault({ "Notes/plan.md": PLAN }), alice = device(vault);
  await alice.workspace.scan();
  const thread = await alice.comments.post({ path: "Notes/plan.md", selector: { quote: "The build may slip." }, text: "Add a fallback date.", agent: AGENT });
  let raw = PLAN;
  for (const edit of ["# Plan\nIntro line.\n", "We ship on Monday.", "The build may slip by a week."]) {
    raw = edit.startsWith("#") ? raw.replace("# Plan\n", edit) : edit.startsWith("We") ? raw.replace("We ship on Friday.", edit) : raw.replace("The build may slip.", edit);
    await rewrite(alice, vault, "Notes/plan.md", raw);
  }
  const replied = await alice.comments.reply({ threadId: thread.id, text: "Moved to Monday.", agent: AGENT, expectedHeads: thread.heads });
  const reply = replied.comments[1];
  assert.deepEqual([reply.depth, reply.parentId, reply.author], [1, thread.id, "alice"]);
  assert.deepEqual(reply.agent, AGENT);
  assert.equal(reply.origin.version.hash, md.digest(raw));
  assert.notEqual(reply.origin.version.hash, replied.comments[0].origin.version.hash);
  assert.equal(reply.origin.quote, "The build may slip by a week.");
  assert.equal(reply.origin.startLine, 6);
  assert.equal(replied.comments[0].origin.quote, "The build may slip.");
  assert.equal(replied.anchor.quote, "The build may slip by a week.");
});

test("an agent resolves and reopens a thread with the operator's rights and the change names the agent", async () => {
  const vault = sharedVault({ "Notes/plan.md": PLAN }), alice = device(vault), bob = device(vault, { actor: "bob" });
  await alice.workspace.scan();
  const thread = await alice.comments.post({ path: "Notes/plan.md", selector: { quote: "We ship on Friday." }, text: "Confirm the date.", agent: AGENT });
  await bob.workspace.scan(); await bob.journal.refresh();
  await assert.rejects(bob.comments.setState({ id: thread.id, resolved: true, expectedHeads: thread.heads, agent: AGENT }), /owner/);
  const resolved = await alice.comments.setState({ id: thread.id, resolved: true, expectedHeads: thread.heads, agent: AGENT });
  assert.equal(resolved.state, "resolved");
  assert.deepEqual(resolved.comments[0].changes.map(change => [change.to, change.by, change.agent?.model]), [["resolved", "alice", "Opus 5.5"]]);
  await assert.rejects(alice.comments.setState({ id: thread.id, resolved: false, expectedHeads: thread.heads, agent: AGENT }), /changed/);
  const reopened = await alice.comments.setState({ id: thread.id, resolved: false, expectedHeads: resolved.heads, agent: AGENT });
  assert.equal(reopened.state, "open");
});

test("a refused comment request says why in its code, and never that the result is unknown", async () => {
  const vault = sharedVault({ "Notes/plan.md": PLAN }), alice = device(vault), bob = device(vault, { actor: "bob" }), path = "Notes/plan.md";
  await alice.workspace.scan();
  const { id, heads: old } = await alice.comments.post({ path, selector: { quote: "We ship on Friday." }, text: "Confirm the date.", agent: AGENT });
  const topic = alice.comments.revision("document", id), liked = await alice.comments.react(id, "like", { ...topic, expectedCommentHeads: old, expectedHeads: [] });
  assert.ok(liked, "the versions that were just read are accepted");
  await alice.comments.setState({ id, resolved: true, expectedHeads: old, agent: AGENT });
  await bob.workspace.scan(); await bob.journal.refresh();
  const now = alice.comments.revision("document", id), heads = [...alice.comments.comment(id).heads], late = md.digest("an older page");
  const refusals = {
    "comment.post with a quote that stands at two places": [() => alice.comments.post({ path, selector: { quote: "foo" }, text: "x", agent: AGENT }), "INVALID_ARGUMENT", "ORBIT_COMMENT_SELECTOR_AMBIGUOUS"],
    "comment.post with a quote that stands nowhere": [() => alice.comments.post({ path, selector: { quote: "absent text" }, text: "x", agent: AGENT }), "NOT_FOUND", "ORBIT_COMMENT_SELECTOR_NOT_FOUND"],
    "comment.capture on an older page": [() => alice.comments.capture({ path, expectedHash: late, from: 0, to: 4 }), "CONFLICT"],
    "comment.capture outside the page": [() => alice.comments.capture({ path, expectedHash: md.digest(PLAN), from: 0, to: PLAN.length + 1 }), "INVALID_ARGUMENT"],
    "comment.reply with old versions": [() => alice.comments.reply({ threadId: id, text: "x", expectedHeads: old, agent: AGENT }), "CONFLICT"],
    "comment.reply to a resolved thread": [() => alice.comments.reply({ threadId: id, text: "x", expectedHeads: heads, agent: AGENT }), "CONFLICT"],
    "comment.add to a thread that changed": [() => alice.comments.add({ topicKind: "document", topicId: id, text: "x", ...topic, expectedParentHeads: old }), "CONFLICT"],
    "comment.state with old versions": [() => alice.comments.setState({ id, resolved: false, expectedHeads: old, agent: AGENT }), "CONFLICT"],
    "comment.edit on an older page": [() => alice.comments.edit(id, { text: "x" }, { ...now, expectedSourceHash: late, expectedHeads: heads }), "CONFLICT"],
    "comment.edit without versions": [() => alice.comments.edit(id, { text: "x" }, {}), "INVALID_ARGUMENT"],
    "comment.edit of a comment that is gone": [() => alice.comments.edit(OLD_ID, { text: "x" }, { expectedHeads: old }), "NOT_FOUND"],
    "comment.open of a comment that is gone": [() => alice.comments.open(OLD_ID), "NOT_FOUND"],
    "comment.react with old versions of the comment": [() => alice.comments.react(id, "dislike", { ...now, expectedCommentHeads: old, expectedHeads: liked.heads }), "CONFLICT"],
    "comment.react with old versions of the own reaction": [() => alice.comments.react(id, "dislike", { ...now, expectedCommentHeads: heads, expectedHeads: [] }), "CONFLICT"],
    "comment.state on another member's comment": [() => bob.comments.setState({ id, deleted: true, expectedHeads: heads, agent: AGENT }), "FORBIDDEN"],
    "comment.resolve on another member's thread": [() => bob.comments.resolve(id, false, { ...now, expectedHeads: heads }), "FORBIDDEN"],
    "comment.edit of another member's words": [() => bob.comments.edit(id, { text: "x" }, { ...now, expectedHeads: heads }), "FORBIDDEN"],
  };
  const got = {};
  for (const [request, [send]] of Object.entries(refusals)) got[request] = await send().then(() => ["accepted"], error => { const { code, detail } = requestError(error); return detail ? [code, detail] : [code]; });
  assert.deepEqual(got, Object.fromEntries(Object.entries(refusals).map(([request, [, ...codes]]) => [request, codes])));
  assert.deepEqual([...alice.comments.comment(id).heads], heads, "nothing was written");
});

test("another device reads the agent tags and the origins from the shared store", async () => {
  const vault = sharedVault({ "Notes/plan.md": PLAN }), alice = device(vault), bob = device(vault, { actor: "bob" });
  await alice.workspace.scan();
  const thread = await alice.comments.post({ path: "Notes/plan.md", selector: { quote: "We ship on Friday." }, text: "Confirm the date.", agent: AGENT });
  await bob.workspace.scan(); await bob.journal.refresh();
  const seen = await bob.comments.threads({ path: "Notes/plan.md" });
  assert.equal(seen.threads.length, 1);
  assert.equal(seen.threads[0].id, thread.id);
  assert.deepEqual(seen.threads[0].comments[0].agent, AGENT);
  assert.equal(seen.threads[0].comments[0].origin.quote, "We ship on Friday.");
});

test("a record of an older build reads as a list of one forever; a reply, an edit and a state change on it carry their authors", async () => {
  const vault = sharedVault({ "Notes/plan.md": PLAN }), alice = device(vault);
  await alice.workspace.scan();
  await alice.comments.post({ path: "Notes/plan.md", selector: { quote: "The build may slip." }, text: "A thread of this build.", agent: AGENT });
  const anchor = await alice.comments.capture({ path: "Notes/plan.md", expectedHash: md.digest(PLAN), from: PLAN.indexOf("We ship"), to: PLAN.indexOf("We ship") + 18 });
  const old = olderBuildThread(vault, anchor);
  await alice.journal.refresh(); await alice.comments.refresh();
  const before = await alice.comments.thread(OLD_ID);
  assert.deepEqual([before.comments[0].authors, before.comments[0].agent, before.comments[0].origin.recorded], [["alice"], null, false]);
  const replied = await alice.comments.reply({ threadId: OLD_ID, text: "An agent answers.", agent: AGENT, expectedHeads: before.heads });
  const reply = alice.journal.get("comment", replied.comments[1].id);
  assert.deepEqual([reply.values.authors, reply.values.agent], [["agent", "alice"], AGENT]);
  await alice.comments.edit(OLD_ID, { text: "edited by hand" }, { ...alice.comments.revision("document", OLD_ID), expectedHeads: replied.heads });
  const edited = await alice.comments.thread(OLD_ID);
  const resolved = await alice.comments.setState({ id: OLD_ID, resolved: true, expectedHeads: edited.heads, agent: AGENT });
  const root = alice.journal.get("comment", OLD_ID);
  assert.equal(root.values.authors, undefined);
  assert.deepEqual(Object.keys(root.conflicts), []);
  assert.deepEqual(root.history.slice(1).map(event => [Object.keys(event.patch).sort().join(","), event.patch.authors.join(",")]).sort(), [["agent,authors,resolved", "agent,alice"], ["authors,text", "alice"]]);
  assert.deepEqual(resolved.comments[0].authors, ["alice"]);
  assert.deepEqual(resolved.comments[0].changes.map(change => [change.to, change.authors.join(","), change.agent?.model || ""]).sort(), [["edited", "alice", ""], ["resolved", "agent,alice", AGENT.model]]);
  assert.equal(vault.files.get(eventPath(old.event)), old.raw);
});

test("authors are managed by identity: a writer cannot choose them, and a list that does not end with the writer or names an agent without the agent first is refused", async () => {
  const vault = sharedVault({ "Notes/plan.md": PLAN }), alice = device(vault);
  await alice.workspace.scan();
  const anchor = await alice.comments.capture({ path: "Notes/plan.md", expectedHash: md.digest(PLAN), from: PLAN.indexOf("We ship"), to: PLAN.indexOf("We ship") + 18 });
  const values = { taskId: "", decisionId: "", documentId: OLD_ID, parentId: "", anchor, text: "x", deleted: false, resolved: false };
  await assert.rejects(alice.journal.mutate("comment", OLD_ID, { ...values, authors: ["alice"] }, { expectedHeads: [] }), /authors are managed by identity/);
  await assert.rejects(alice.journal.mutate("comment", OLD_ID, values, { expectedHeads: [], agent: { harness: "Claude Code" } }), /Name the agent/);
  const genesis = { schema: 1, id: "22222222-1234-4234-8234-123456789abc", entity: "comment", entityId: OLD_ID, actor: "alice", at: "2026-12-01T09:00:00.000Z", parents: [], patch: { owner: "alice", ...values } };
  assert.doesNotThrow(() => envelope({ ...genesis, patch: { ...genesis.patch, authors: ["agent", "alice"], agent: AGENT } }));
  for (const patch of [{ authors: ["agent", "alice"] }, { agent: AGENT }, { authors: ["alice"], agent: AGENT }, { authors: ["alice", "agent"], agent: AGENT }, { authors: [] }]) {
    assert.throws(() => envelope({ ...genesis, patch: { ...genesis.patch, ...patch } }), /authors|agent|Authors/);
  }
  const { project } = require("../../orbit-core/collab/core-constants");
  assert.throws(() => project("comment", OLD_ID, [{ ...genesis, patch: { ...genesis.patch, authors: ["bob"] } }]), /authors end with its writer/);
  assert.doesNotThrow(() => envelope(concurrent(genesis, { resolved: true, authors: ["agent", "alice"], agent: AGENT })));
  assert.throws(() => envelope(concurrent(genesis, { resolved: true, authors: ["alice", "agent"], agent: AGENT })), /authors|Authors/);
});

test("two devices change one thread at the same time: each change keeps its authors and authorship never turns into a conflict", async () => {
  const vault = sharedVault({ "Notes/plan.md": PLAN }), alice = device(vault);
  await alice.workspace.scan();
  const thread = await alice.comments.post({ path: "Notes/plan.md", selector: { quote: "We ship on Friday." }, text: "Confirm the date.", agent: AGENT });
  const head = alice.journal.get("comment", thread.id).history[0];
  const fromAgent = concurrent(head, { resolved: true, authors: ["agent", "alice"], agent: AGENT });
  const byHand = concurrent(head, { text: "Confirm the date with the client.", authors: ["alice"] });
  for (const event of [fromAgent, byHand]) vault.put(eventPath(event), `${JSON.stringify(event, null, 2)}\n`);
  const other = device(vault);
  await other.workspace.scan(); await other.journal.refresh();
  const record = other.journal.get("comment", thread.id);
  assert.deepEqual(Object.keys(record.conflicts), []);
  assert.deepEqual([record.values.authors, record.values.agent, record.values.resolved, record.values.text], [["agent", "alice"], AGENT, true, "Confirm the date with the client."]);
  assert.equal(record.heads.length, 2);
  const model = await other.comments.thread(thread.id);
  assert.deepEqual(model.comments[0].changes.map(change => [change.to, change.authors.join(",")]).sort(), [["edited", "alice"], ["resolved", "agent,alice"]]);
});

test("an admin who resolves a member's thread is named in the change, and the event keeps the owner as its actor", async () => {
  const vault = sharedVault({ "Notes/plan.md": PLAN }), alice = device(vault), bob = device(vault, { actor: "bob" });
  await alice.workspace.scan();
  const thread = await alice.comments.post({ path: "Notes/plan.md", selector: { quote: "We ship on Friday." }, text: "Confirm the date.", agent: AGENT });
  bob.journal.isAdmin = login => login === "bob"; bob.plugin.api.isAdmin = login => login === "bob";
  await bob.workspace.scan(); await bob.journal.refresh();
  const seen = await bob.comments.thread(thread.id);
  const resolved = await bob.comments.setState({ id: thread.id, resolved: true, expectedHeads: seen.heads, agent: AGENT });
  const event = bob.journal.get("comment", thread.id).history.at(-1);
  assert.deepEqual([event.actor, event.patch.authors, event.patch.agent], ["alice", ["agent", "bob"], AGENT]);
  assert.deepEqual(resolved.comments[0].changes.map(change => [change.to, change.by, change.authors.join(",")]), [["resolved", "bob", "agent,bob"]]);
  assert.deepEqual(resolved.comments[0].authors, ["agent", "alice"]);
});

test("the read model lists threads of live, restored and kept pages by default and the others on request", () => {
  const { threadFilter, threadMatches } = require("../../orbit-core/collab/comment-read-model");
  const thread = (state, kept = false) => ({ state: "open", comments: [], lastActivity: "2026-12-03T10:00:00.000Z", document: { state, path: "a.md", kept } });
  assert.deepEqual(["live", "restored", "unknown", "archived", "deleted"].filter(state => threadMatches(thread(state), threadFilter({}))), ["live", "restored", "unknown"]);
  assert.equal(threadMatches(thread("archived", true), threadFilter({})), true);
  assert.equal(threadMatches(thread("archived"), threadFilter({ document: "archived" })), true);
  assert.equal(threadMatches(thread("live"), threadFilter({ document: "deleted" })), false);
  assert.equal(threadMatches(thread("deleted"), threadFilter({ document: "any" })), true);
  assert.throws(() => threadFilter({ document: "gone" }), { code: "INVALID_ARGUMENT" });
});

test("a reply this device cannot read stays in its thread as a held entry with its state and reason and no text", async () => {
  const vault = sharedVault({ "Notes/plan.md": PLAN }), alice = device(vault);
  await alice.workspace.scan();
  const thread = await alice.comments.post({ path: "Notes/plan.md", selector: { quote: "We ship on Friday." }, text: "Confirm the date.", agent: AGENT });
  const replyId = "33333333-1234-4234-8234-123456789abc";
  const event = { schema: 1, id: "44444444-1234-4234-8234-123456789abc", entity: "comment", entityId: replyId, actor: "alice", at: new Date().toISOString(), parents: [],
    patch: { owner: "alice", taskId: "", decisionId: "", documentId: thread.id, parentId: thread.id, text: "from a newer build", deleted: false, mood: "future field" } };
  vault.put(eventPath(event), JSON.stringify(event, null, 2));
  await alice.journal.refresh();
  assert.equal(alice.journal.heldRecord("comment", replyId)?.hold, "newer");
  alice.comments.heldIn("document", thread.id);
  await new Promise(resolve => setTimeout(resolve, 20));
  const seen = await alice.comments.thread(thread.id);
  const held = seen.comments.find(comment => comment.id === replyId);
  assert.ok(held, JSON.stringify(seen.comments.map(comment => comment.id)));
  assert.deepEqual([held.depth, held.parentId, held.body, held.held.state, held.author], [1, thread.id, "", "newer", "alice"]);
  assert.deepEqual(alice.comments.heldIn("document", thread.id).map(entry => [entry.id, entry.parentId, entry.hold]), [[replyId, thread.id, "newer"]]);
  assert.equal(seen.comments.length, 2);
});

test("threads filter by state, writer, author and time and page with a cursor", async () => {
  const vault = sharedVault({ "Notes/plan.md": PLAN, "Notes/other.md": "Other note text\n" }), alice = device(vault);
  await alice.workspace.scan();
  const first = await alice.comments.post({ path: "Notes/plan.md", selector: { quote: "We ship on Friday." }, text: "one", agent: AGENT });
  const anchor = await alice.comments.capture({ path: "Notes/other.md", expectedHash: md.digest("Other note text\n"), from: 0, to: 10 });
  await alice.comments.add({ topicKind: "document", anchor, text: "two", expectedSourceHash: anchor.documentHash });
  await alice.comments.setState({ id: first.id, resolved: true, expectedHeads: first.heads, agent: AGENT });
  const all = await alice.comments.threads();
  assert.equal(all.total, 2);
  assert.deepEqual((await alice.comments.threads({ state: "resolved" })).threads.map(thread => thread.id), [first.id]);
  assert.deepEqual((await alice.comments.threads({ writer: "agent" })).threads.map(thread => thread.id), [first.id]);
  assert.equal((await alice.comments.threads({ writer: "human" })).threads.length, 1);
  assert.equal((await alice.comments.threads({ author: "bob" })).threads.length, 0);
  assert.equal((await alice.comments.threads({ since: "2999-01-01T00:00:00.000Z" })).threads.length, 0);
  const page = await alice.comments.threads({ limit: 1 });
  assert.equal(page.threads.length, 1);
  const next = await alice.comments.threads({ limit: 1, cursor: page.next });
  assert.equal(next.threads.length, 1);
  assert.notEqual(next.threads[0].id, page.threads[0].id);
  assert.equal(next.next, null);
  await assert.rejects(alice.comments.threads({ state: "closed" }), { code: "INVALID_ARGUMENT" });
  await assert.rejects(alice.comments.threads({ limit: 1000 }), { code: "INVALID_ARGUMENT" });
});

test("an agent may discuss a visible page its operator cannot edit, but may not move the range or resolve another member's thread", async () => {
  const locked = "---\nOwner: alice\norbit_permission: owner\n---\n# Locked\nOnly alice edits this page.\n";
  const vault = sharedVault({ "Notes/locked.md": locked }), alice = device(vault), bob = device(vault, { actor: "bob" });
  await alice.workspace.scan(); await bob.workspace.scan();
  const review = await bob.comments.post({ path: "Notes/locked.md", selector: { quote: "Only alice edits this page." }, text: "Check the wording.", agent: AGENT });
  assert.deepEqual(review.comments[0].authors, ["agent", "bob"]);
  const from = locked.indexOf("Locked"), anchor = await bob.comments.capture({ path: "Notes/locked.md", from, to: from + 6, expectedHash: md.digest(locked) });
  await assert.rejects(bob.comments.reattach(review.id, anchor, { expectedHeads: review.heads, expectedSourceHash: anchor.documentHash, agent: AGENT }), /edit|permission/i);
  const own = await alice.comments.post({ path: "Notes/locked.md", selector: { quote: "Only alice edits this page." }, text: "mine", agent: AGENT });
  assert.equal(own.comments[0].author, "alice");
  await bob.journal.refresh();
  const reply = await bob.comments.reply({ threadId: own.id, text: "I agree.", agent: AGENT, expectedHeads: own.heads });
  assert.deepEqual(reply.comments[1].authors, ["agent", "bob"]);
  await assert.rejects(bob.comments.setState({ id: own.id, resolved: true, agent: AGENT, expectedHeads: own.heads }), /owner/i);
  assert.equal(vault.files.get("Notes/locked.md"), locked);
});

test("AUD-08: an event write that fails halfway leaves no partial event or staging file, and the journal stays loadable", async () => {
  const vault = sharedVault({ "Notes/plan.md": PLAN }), alice = device(vault);
  await alice.workspace.scan();
  const write = vault.adapter.write;
  vault.adapter.rename = async (from, to) => { const raw = vault.files.get(from); vault.files.delete(from); vault.objects.delete(from); vault.put(to, raw); };
  try {
    const ok = await alice.comments.post({ path: "Notes/plan.md", selector: { quote: "We ship on Friday." }, text: "first", agent: AGENT });
    assert.ok(ok.id);
    vault.adapter.write = async (file, raw) => {
      if (file.endsWith(".tmp") && file.includes("event-")) { await write(file, raw.slice(0, 25)); throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" }); }
      return write(file, raw);
    };
    await assert.rejects(alice.comments.post({ path: "Notes/plan.md", selector: { quote: "The build may slip." }, text: "second", agent: AGENT }), /ENOSPC/);
  } finally { vault.adapter.write = write; }
  const files = [...vault.files.keys()];
  assert.deepEqual(files.filter(file => file.endsWith(".tmp")), []);
  assert.equal(files.some(file => file.includes("provenance")), false);
  const partial = files.filter(file => /\/events\//.test(file)).filter(file => { try { JSON.parse(vault.files.get(file)); return false; } catch { return true; } });
  assert.deepEqual(partial, []);
  const fresh = device(vault);
  await fresh.journal.refresh();
  assert.deepEqual(fresh.journal.errors(), []);
  assert.equal(fresh.journal.list("comment").length, 1);
});
