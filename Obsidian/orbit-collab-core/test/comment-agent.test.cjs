"use strict";
const { afterEach, test } = require("node:test");
const assert = require("node:assert/strict");
const md = require("../markdown");
const { envelope } = require("../../orbit-core/collab/core-constants");
const { provenancePath } = require("../provenance");
const { sharedVault, device, disposeDevices } = require("./comment-service-fixture.cjs");

afterEach(() => disposeDevices());

const AGENT = { harness: "Claude Code", model: "Opus 5.5" };
const PLAN = "# Plan\nWe ship on Friday.\n\n## Risks\nThe build may slip.\n\n## Notes\nfoo one\nfoo two\nfoo three\nfoo four\nfoo five\n";
const eventFileOf = (vault, event) => [...vault.files.keys()].find(file => file.endsWith(`/${event.id}.json`) && file !== provenancePath(event.id, event.at));
async function rewrite(node, vault, path, raw) { vault.put(path, raw); await node.workspace.scan(); await node.comments.refresh(); }

test("an agent's thread keeps the journal event in the format every older build reads; the agent and the origin live in a provenance record", async () => {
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
  assert.deepEqual(Object.keys(event.patch).sort(), ["anchor", "decisionId", "deleted", "documentId", "owner", "parentId", "resolved", "taskId", "text"]);
  const provenance = JSON.parse(vault.files.get(provenancePath(genesis.id, genesis.at)));
  assert.deepEqual([provenance.event, provenance.entity, provenance.entityId, provenance.actor, provenance.at], [genesis.id, "comment", thread.id, "alice", genesis.at]);
  assert.deepEqual(provenance.agent, AGENT);
  assert.deepEqual(provenance.authors, ["agent", "alice"]);
  assert.deepEqual(thread.comments[0].authors, ["agent", "alice"]);
  assert.equal(provenance.range.mode, "text");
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

test("a provenance record that does not match its event is ignored", async () => {
  const vault = sharedVault({ "Notes/plan.md": PLAN }), alice = device(vault);
  await alice.workspace.scan();
  const anchor = await alice.comments.capture({ path: "Notes/plan.md", expectedHash: md.digest(PLAN), from: PLAN.indexOf("We ship"), to: PLAN.indexOf("We ship") + 18 });
  const human = await alice.comments.add({ topicKind: "document", anchor, text: "by hand", expectedSourceHash: anchor.documentHash });
  const genesis = alice.journal.get("comment", human.id).history[0], path = provenancePath(genesis.id, genesis.at);
  const forged = { ...JSON.parse(vault.files.get(path)), actor: "mallory", agent: AGENT };
  vault.put(path, JSON.stringify(forged));
  const fresh = device(vault);
  await fresh.workspace.scan(); await fresh.journal.refresh();
  const thread = await fresh.comments.thread(human.id);
  assert.equal(thread.comments[0].agent, null);
  assert.equal(thread.comments[0].origin.recorded, false);
});

test("a provenance record whose authors are not the agent and its actor is refused", () => {
  const { validateProvenance, makeProvenance, provenanceFor } = require("../provenance");
  const event = { id: "11111111-2222-4333-8444-555555555555", entity: "comment", entityId: "66666666-7777-4888-9999-aaaaaaaaaaaa", actor: "alice", at: "2026-12-03T10:00:00.000Z" };
  const made = makeProvenance(event, { agent: AGENT });
  assert.deepEqual(made.authors, ["agent", "alice"]);
  for (const authors of [["agent", "bob"], ["alice", "agent"], ["alice"], ["agent", "alice", "bob"]]) assert.throws(() => validateProvenance({ ...made, authors }), /Invalid provenance/);
  assert.throws(() => validateProvenance({ ...made, agent: undefined }), /Invalid provenance/);
  assert.throws(() => makeProvenance(event, {}), /Invalid provenance/);
  assert.equal(provenanceFor({ agent: null, origin: null, range: null }), null);
});

test("a failed event write leaves no provenance record behind", async () => {
  const vault = sharedVault({ "Notes/plan.md": PLAN }), alice = device(vault);
  await alice.workspace.scan();
  const write = vault.adapter.write;
  vault.adapter.write = async (file, raw) => { if (!file.includes("provenance") && file.endsWith(".json") && raw.includes("\"entity\": \"comment\"")) throw new Error("disk full"); return write(file, raw); };
  try { await assert.rejects(alice.comments.post({ path: "Notes/plan.md", selector: { quote: "We ship on Friday." }, text: "x", agent: AGENT }), /disk full/); }
  finally { vault.adapter.write = write; }
  assert.deepEqual([...vault.files.keys()].filter(file => file.includes("provenance")), []);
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

test("provenance packs with the journal: three hundred threads go from one file per event to a few packs, and every record is still read", async () => {
  const lines = Array.from({ length: 300 }, (_, index) => `Line ${index + 1} to comment on.`).join("\n");
  const vault = sharedVault({ "Notes/many.md": `# Many\n${lines}\n` }), alice = device(vault);
  await alice.workspace.scan();
  const roots = [];
  for (let line = 2; line <= 301; line++) roots.push(await alice.comments.post({ path: "Notes/many.md", selector: { lines: { from: line, to: line } }, text: `about ${line}`, agent: AGENT }));
  for (const thread of roots) await alice.comments.setState({ id: thread.id, resolved: true, expectedHeads: thread.heads, agent: AGENT });
  const count = () => {
    const files = [...vault.files.keys()];
    return { events: files.filter(file => /\/events\//.test(file) && !file.includes("/packs/")).length, packs: files.filter(file => file.includes("/packs/events/") || /packs\/[0-9a-f-]{36}/.test(file)).length,
      provenance: files.filter(file => file.includes("provenance") && !file.includes("/packs/")).length, provenancePacks: files.filter(file => file.includes("provenance") && file.includes("/packs/")).length };
  };
  const before = count();
  const summary = await alice.journal.compact({ force: true, now: Date.now() + 400 * 864e5 });
  const after = count();
  assert.equal(before.provenance, 600);
  assert.ok(summary.events > 0, JSON.stringify(summary));
  assert.equal(summary.provenance, 600);
  assert.deepEqual([after.events, after.provenance, after.provenancePacks], [0, 0, summary.packs.length], JSON.stringify({ before, after, summary }));
  const fresh = device(vault);
  await fresh.workspace.scan(); await fresh.journal.refresh();
  const seen = await fresh.comments.threads({ path: "Notes/many.md", state: "all", limit: 100 });
  assert.equal(seen.total, 300);
  assert.ok(seen.threads.every(thread => thread.comments[0].authors.join(",") === "agent,alice" && thread.comments[0].origin.recorded && thread.comments[0].changes.some(change => change.to === "resolved" && change.agent?.model === AGENT.model)));
});

test("an agent writes with its operator's rights and never more: a page the operator may not edit refuses the comment", async () => {
  const locked = "---\nOwner: alice\norbit_permission: owner\n---\n# Locked\nOnly alice edits this page.\n";
  const vault = sharedVault({ "Notes/locked.md": locked }), alice = device(vault), bob = device(vault, { actor: "bob" });
  await alice.workspace.scan(); await bob.workspace.scan();
  await assert.rejects(bob.comments.post({ path: "Notes/locked.md", selector: { quote: "Only alice edits this page." }, text: "x", agent: AGENT }), /edit|permission|owner/i);
  const own = await alice.comments.post({ path: "Notes/locked.md", selector: { quote: "Only alice edits this page." }, text: "mine", agent: AGENT });
  assert.equal(own.comments[0].author, "alice");
  await bob.journal.refresh();
  await assert.rejects(bob.comments.reply({ threadId: own.id, text: "x", agent: AGENT, expectedHeads: own.heads }), /edit|permission|owner/i);
});

test("AUD-08: an event write that fails halfway leaves no partial event, provenance or staging file, and the journal stays loadable", async () => {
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
  assert.equal(files.filter(file => file.includes("provenance")).length, 1);
  const partial = files.filter(file => /\/events\//.test(file)).filter(file => { try { JSON.parse(vault.files.get(file)); return false; } catch { return true; } });
  assert.deepEqual(partial, []);
  const fresh = device(vault);
  await fresh.journal.refresh();
  assert.deepEqual(fresh.journal.errors(), []);
  assert.equal(fresh.journal.list("comment").length, 1);
});

const { readCommentFormat, setCommentFormat, recordCapability, commentFormatInfo } = require("../comment-format");
const { place } = require("../store-layout");

function switchable(node, vault, { admin = true, devices = [] } = {}) {
  node.plugin.isAdmin = login => admin && login === node.plugin.getActor();
  node.plugin.deviceId = () => "11111111-2222-4333-8444-555555555555";
  node.plugin.suiteBuild = () => "0.1.0+2026.12.03-dev.18";
  node.plugin.ensureFolders = async folders => { for (const folder of folders) vault.folders.add(folder); };
  node.plugin.devices = new Map(devices.map(record => [record.device, { record }]));
  node.plugin.readDevices = async () => {};
  node.journal.comments = () => node.plugin.commentFormatState?.settings || null;
}

test("comment format 2: off by default, refused while a recent device runs an older build, turned on with force, and comments then carry authors and agent in the record", async () => {
  const vault = sharedVault({ "Notes/plan.md": PLAN }), alice = device(vault);
  const old = { schema: 1, login: "bob", device: "99999999-2222-4333-8444-555555555555", build: "0.1.0+2026.12.01-dev.17", decisionFormat: 2, at: new Date().toISOString() };
  const mine = { schema: 1, login: "alice", device: "11111111-2222-4333-8444-555555555555", build: "0.1.0+2026.12.03-dev.18", decisionFormat: 2, at: new Date().toISOString() };
  switchable(alice, vault, { devices: [old, mine] });
  await alice.workspace.scan();
  assert.equal((await readCommentFormat(alice.plugin)).format, 1);
  const before = await alice.comments.post({ path: "Notes/plan.md", selector: { quote: "We ship on Friday." }, text: "format one", agent: AGENT });
  assert.equal(alice.journal.get("comment", before.id).values.authors, undefined);
  assert.deepEqual(before.comments[0].authors, ["agent", "alice"]);
  await recordCapability(alice.plugin);
  const info = await commentFormatInfo(alice.plugin);
  assert.deepEqual(info.blocking.map(item => item.login), ["bob"]);
  await assert.rejects(setCommentFormat(alice.plugin, { format: 2 }), error => error.code === "CONFLICT" && /@bob/.test(error.message));
  switchable(alice, vault, { admin: false, devices: [old, mine] });
  await assert.rejects(setCommentFormat(alice.plugin, { format: 2, force: true }), { code: "FORBIDDEN" });
  switchable(alice, vault, { devices: [old, mine] });
  const on = await setCommentFormat(alice.plugin, { format: 2, force: true });
  assert.deepEqual([on.format, on.formatBy], [2, "alice"]);
  assert.ok(vault.files.has(place("commentFormat")));
  const after = await alice.comments.post({ path: "Notes/plan.md", selector: { quote: "The build may slip." }, text: "format two", agent: AGENT });
  const record = alice.journal.get("comment", after.id);
  assert.deepEqual([record.values.authors, record.values.agent], [["agent", "alice"], AGENT]);
  assert.equal(record.values.origin.quote, "The build may slip.");
  assert.equal(record.values.range.mode, "text");
  const genesis = record.history[0];
  assert.equal(vault.files.has(require("../provenance").provenancePath(genesis.id, genesis.at)), false);
  const replied = await alice.comments.reply({ threadId: before.id, text: "reply after the switch", agent: AGENT, expectedHeads: before.heads });
  assert.deepEqual(replied.comments.find(comment => comment.depth === 1).authors, ["agent", "alice"]);
  assert.equal(replied.comments[0].format, 1);
  const resolved = await alice.comments.setState({ id: before.id, resolved: true, expectedHeads: replied.heads, agent: AGENT });
  assert.equal(alice.journal.get("comment", before.id).values.authors, undefined);
  assert.equal(resolved.comments[0].changes.at(-1).agent.model, AGENT.model);
  const fresh = device(vault);
  switchable(fresh, vault, { devices: [old, mine] });
  await readCommentFormat(fresh.plugin);
  await fresh.workspace.scan(); await fresh.journal.refresh();
  const mixed = await fresh.comments.threads({ path: "Notes/plan.md" });
  assert.deepEqual(mixed.threads.map(thread => thread.comments[0].format).sort(), [1, 2]);
  assert.ok(mixed.threads.every(thread => thread.comments[0].authors.join(",") === "agent,alice" && thread.comments[0].agent?.model === AGENT.model));
  await fresh.comments.setState({ id: after.id, resolved: true, expectedHeads: mixed.threads.find(thread => thread.id === after.id).heads, agent: AGENT });
  await fresh.journal.compact({ force: true, now: Date.now() + 400 * 864e5 });
  const reread = device(vault);
  switchable(reread, vault, { devices: [old, mine] });
  await reread.workspace.scan(); await reread.journal.refresh();
  const packed = await reread.comments.threads({ path: "Notes/plan.md", state: "all" });
  const two = packed.threads.find(thread => thread.id === after.id);
  assert.deepEqual([two.comments[0].format, two.comments[0].authors, two.comments[0].origin.quote], [2, ["agent", "alice"], "The build may slip."]);
});

test("format 2 fields are refused while the switch is off and an inconsistent author list is never accepted", async () => {
  const vault = sharedVault({ "Notes/plan.md": PLAN }), alice = device(vault);
  await alice.workspace.scan();
  const anchor = await alice.comments.capture({ path: "Notes/plan.md", expectedHash: md.digest(PLAN), from: PLAN.indexOf("We ship"), to: PLAN.indexOf("We ship") + 18 });
  const id = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
  const values = { taskId: "", decisionId: "", documentId: id, parentId: "", anchor, text: "x", deleted: false, resolved: false };
  await assert.rejects(alice.journal.mutate("comment", id, { ...values, authors: ["alice"] }, { expectedHeads: [] }), /Comment format 2 is off/);
  alice.journal.comments = () => ({ format: 2 });
  await assert.rejects(alice.journal.mutate("comment", id, { ...values, authors: ["agent", "bob"], agent: AGENT }, { expectedHeads: [] }), /authors/);
  await assert.rejects(alice.journal.mutate("comment", id, { ...values, agent: AGENT }, { expectedHeads: [] }), /authors/);
});
