import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { requireWithObsidian } from "./helpers/obsidian.mjs";
import { memoryApp, recordPlugin } from "./helpers/memory-vault.mjs";

const require = requireWithObsidian(import.meta.url);
const { CommentService } = require("../plugins/orbit-personal/src/comment-service.js");
const { CommentStore, fold, validateEvent } = require("../plugins/orbit-personal/src/comment-store.js");
const { anchorHash } = require("../../orbit-core/collab/comment-anchor");
const { personalAdapter } = require("../plugins/orbit-personal/src/comment-interface.js");
const { useEdition } = require("../../orbit-core/comments/edition");
const { configureI18n, registerCatalogs } = require("../../orbit-core/runtime/i18n");

const AGENT = Object.freeze({ harness: "Claude Code", model: "Opus 5.5" });
const NOTE = "Notes/Plan.md";
const TEXT = "# Plan\n\nFirst paragraph about the budget.\n\nSecond paragraph about the timeline.\n\n## Risks\n\n- Late delivery\n- Missing data\n\n```js\nconst x = 1;\n```\n\n$$\nE = mc^2\n$$\n\n![[diagram.png]]\n";

function setup({ files = { [NOTE]: TEXT }, clock = Date.UTC(2026, 11, 3, 10) } = {}) {
  const app = memoryApp();
  app.vault.adapter.rename = async (from, to) => { app.files.set(to, app.files.get(from)); app.files.delete(from); };
  for (const [path, text] of Object.entries(files)) app.put(path, text);
  const plugin = recordPlugin(app);
  let now = clock;
  const service = new CommentService(plugin);
  service.store.now = () => new Date(now += 1000);
  return { app, plugin, service, events: () => [...app.files.keys()].filter(path => path.startsWith("Orbit/data/comments/")) };
}
const eventId = n => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const THREAD = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const WHOLE = Object.freeze({ kind: "document", path: NOTE, documentKey: "", documentHash: "a".repeat(64), textHash: "a".repeat(64), from: 0, to: 0, quote: "", prefix: "", suffix: "" });
const ORIGIN = Object.freeze({ version: { hash: "b".repeat(64), blob: "c".repeat(40) }, state: "document", quote: "", length: 0, from: 0, to: 0, line: 0, endLine: 0, headings: [], block: "document" });
const eventOf = (n, parents, patch) => validateEvent({ schema: 1, id: eventId(n), entity: "comment", entityId: THREAD, at: new Date(Date.UTC(2026, 11, 3, 10, n)).toISOString(), parents: parents.map(eventId), patch: { ...patch, authors: ["me"] } });
const FIRST = eventOf(0, [], { documentId: THREAD, text: "Hello", resolved: false, deleted: false, anchor: WHOLE, origin: ORIGIN });
const failing = (code, message = "locked") => Object.assign(new Error(message), { code });
const codeOf = async promise => { try { await promise; return "resolved"; } catch (error) { return error.code || error.message; } };

describe("comments in Orbit in Obsidian Personal: the agent interface", () => {
  it("posts on a passage across paragraphs and headings, as the agent for the person, with the record holding the authors", async () => {
    const { app, service, events } = setup();
    await service.start();
    const thread = await service.request("comment.post", { path: NOTE, selector: { start: { quote: "First paragraph" }, end: { quote: "- Late delivery" } }, text: "Is the budget final?", agent: AGENT });
    assert.equal(thread.path, NOTE);
    assert.equal(thread.state, "open");
    assert.equal(thread.anchor.status, "attached");
    assert.deepEqual([thread.anchor.startLine, thread.anchor.endLine], [3, 9]);
    assert.ok(thread.anchor.headings.length === 0 || Array.isArray(thread.anchor.headings));
    const [comment] = thread.comments;
    assert.deepEqual(comment.authors, ["agent", "me"]);
    assert.deepEqual(comment.agent, AGENT);
    assert.equal(comment.body, "Is the budget final?");
    assert.equal(comment.origin.recorded, true);
    assert.match(comment.origin.version.blob, /^[0-9a-f]{40}$/);
    assert.match(comment.origin.version.hash, /^[0-9a-f]{64}$/);
    const written = events();
    assert.equal(written.length, 1);
    assert.match(written[0], /^Orbit\/data\/comments\/2026-12\/[0-9a-f-]{36}\.json$/);
    const record = JSON.parse(app.files.get(written[0]));
    assert.deepEqual(Object.keys(record).sort(), ["at", "entity", "entityId", "id", "parents", "patch", "schema"]);
    assert.deepEqual(record.patch.authors, ["agent", "me"]);
    assert.equal("actor" in record || "owner" in record.patch, false);
    assert.equal([...app.files.keys()].some(path => path.endsWith(".part")), false);
  });

  it("comments on an image, a formula and a code block as whole structures, and on the whole note", async () => {
    const { service } = setup();
    await service.start();
    for (const [kind, block] of [["code", "code"], ["math", "math"], ["embed", "embed"]]) {
      const thread = await service.request("comment.post", { path: NOTE, selector: { block: { kind } }, text: `About the ${kind}.`, agent: AGENT });
      assert.equal(thread.anchor.mode, "structure", kind);
      assert.equal(thread.anchor.block, block, kind);
      assert.equal(thread.anchor.status, "attached", "a structure of a note that nobody changed stands where it was chosen");
    }
    const whole = await service.request("comment.post", { path: NOTE, selector: { document: true }, text: "Overall fine.", agent: AGENT });
    assert.equal(whole.anchor.mode, "document");
  });

  it("replies, resolves, reopens and deletes with expectedHeads, and refuses stale heads, a resolved thread and chosen authors", async () => {
    const { service } = setup();
    await service.start();
    const thread = await service.request("comment.post", { path: NOTE, selector: { quote: "Second paragraph" }, text: "Timeline?", agent: AGENT });
    const rootHeads = thread.comments[0].heads;
    const replied = await service.request("comment.reply", { threadId: thread.id, text: "Two weeks.", agent: AGENT, expectedHeads: rootHeads });
    assert.equal(replied.comments.length, 2);
    assert.deepEqual(replied.comments[1].authors, ["agent", "me"]);
    assert.equal(replied.comments[1].origin.state, "range");
    assert.equal(await codeOf(service.request("comment.reply", { threadId: thread.id, text: "Again", agent: AGENT, expectedHeads: ["00000000-0000-4000-8000-000000000000"] })), "CONFLICT");
    const resolved = await service.request("comment.state", { id: thread.id, resolved: true, agent: AGENT, expectedHeads: replied.comments[0].heads });
    assert.equal(resolved.state, "resolved");
    assert.deepEqual(resolved.comments[0].authors, ["agent", "me"]);
    assert.deepEqual(resolved.comments[0].changes.map(change => [change.to, change.authors, change.agent]), [["resolved", ["agent", "me"], AGENT]]);
    assert.equal(await codeOf(service.request("comment.reply", { threadId: thread.id, text: "Late", agent: AGENT, expectedHeads: resolved.comments[0].heads })), "CONFLICT");
    const reopened = await service.request("comment.state", { id: thread.id, resolved: false, agent: AGENT, expectedHeads: resolved.comments[0].heads });
    assert.equal(reopened.state, "open");
    const deleted = await service.request("comment.state", { id: reopened.comments[1].id, deleted: true, agent: AGENT, expectedHeads: reopened.comments[1].heads });
    assert.equal(deleted.comments[1].deleted, true);
    assert.equal(deleted.comments[1].body, "");
    for (const key of ["authors", "author", "actor", "owner"]) assert.equal(await codeOf(service.request("comment.post", { path: NOTE, selector: { quote: "Plan" }, text: "x", agent: AGENT, [key]: ["me"] })), "INVALID_ARGUMENT", key);
    assert.equal(await codeOf(service.request("comment.post", { path: NOTE, selector: { quote: "Plan" }, text: "x" })), "INVALID_ARGUMENT");
    assert.equal(await codeOf(service.request("comment.state", { id: thread.id, resolved: true, deleted: true, agent: AGENT, expectedHeads: [] })), "INVALID_ARGUMENT");
    assert.equal(await codeOf(service.request("comment.post", { path: NOTE, selector: { quote: "Plan" }, text: "x", agent: AGENT, colour: "red" })), "INVALID_ARGUMENT");
    assert.equal(await codeOf(service.request("comment.threads", { author: "me" })), "INVALID_ARGUMENT");
    assert.equal(await codeOf(service.request("comment.post", { path: "Missing.md", selector: { document: true }, text: "x", agent: AGENT })), "NOT_FOUND");
  });

  it("binds concurrent and retried reply IDs to the original caller, target and text, and refuses a new reply to a resolved thread", async () => {
    const { app, plugin, service, events } = setup();
    await service.start();
    const root = await service.request("comment.post", { path: NOTE, selector: { document: true }, text: "Question", agent: AGENT });
    const heads = root.comments[0].heads;
    const source = await service.select({ path: NOTE, selector: { document: true } });
    const request = { threadId: root.id, requestId: "12345678-1234-4123-a123-123456789012", text: "Reply",
      agent: { harness: "Antigravity", model: "Gemini Neon" }, expectedHeads: heads, expectedTopicHeads: heads, expectedSourceHash: source.documentHash };
    const send = (args, backend = service) => backend.request("comment.reply", args);
    for (const agent of [undefined, {}, { harness: "Codex" }])
      assert.equal(await codeOf(send({ ...request, agent })), "INVALID_ARGUMENT");
    for (const requestId of ["", request.requestId.toUpperCase()])
      assert.equal(await codeOf(send({ ...request, requestId })), "INVALID_ARGUMENT");
    assert.equal(await codeOf(send({ ...request, expectedTopicHeads: [request.requestId] })), "CONFLICT");
    assert.equal(await codeOf(send({ ...request, expectedSourceHash: "0".repeat(64) })), "CONFLICT");
    const results = await Promise.all([send(request), send(request)]);
    for (const result of results) assert.deepEqual(result.comments.find(c => c.id === request.requestId)?.agent, request.agent);
    const nested = { ...request, requestId: "12345678-1234-4123-b123-123456789013", parentId: request.requestId };
    assert.equal(await codeOf(send(nested)), "CONFLICT");
    await send({ ...nested, expectedHeads: results[0].comments.find(c => c.id === request.requestId).heads });
    await service.request("comment.state", { id: root.id, resolved: true, expectedHeads: heads, agent: AGENT });
    await assert.rejects(send({ ...request, requestId: "12345678-1234-4123-8123-123456789014" }), { code: "CONFLICT", message: /Reopen the resolved thread/ });
    app.put(NOTE, "Changed after the reply.");
    const fresh = new CommentService(plugin);
    await fresh.start();
    assert.equal((await send(request, fresh)).comments.length, 3);
    for (const change of [{ text: "Different" }, { parentId: request.requestId }, { threadId: request.requestId },
      { agent: { ...request.agent, model: "Another model" } }, { agent: { ...request.agent, harness: "Codex" } }])
      assert.equal(await codeOf(send({ ...request, ...change }, fresh)), "CONFLICT");
    assert.equal(events().length, 4);
  });

  it("selects without writing, and refuses an ambiguous selector with its candidates", async () => {
    const { service, events } = setup({ files: { [NOTE]: "# A\n\nsame words here\n\nsame words here\n" } });
    await service.start();
    const picked = await service.request("comment.select", { path: NOTE, selector: { quote: "same words", occurrence: 2 } });
    assert.deepEqual([picked.startLine, picked.endLine, picked.quote], [5, 5, "same words"]);
    const section = await service.request("comment.select", { path: NOTE, selector: { start: { quote: "same words", occurrence: 1 }, end: { quote: "here\n", occurrence: 1 } } });
    assert.deepEqual([section.startLine, section.endLine], [3, 3], "a selection that ends with its line break ends on that line");
    let error = null;
    try { await service.request("comment.select", { path: NOTE, selector: { quote: "same words" } }); } catch (caught) { error = caught; }
    assert.equal(error?.code, "ORBIT_COMMENT_SELECTOR_AMBIGUOUS");
    assert.match(error.message, /Candidates: \[/);
    assert.equal(events().length, 0);
  });

  it("reads threads by note, state and writer, page by page, newest activity first", async () => {
    const { service } = setup({ files: { [NOTE]: TEXT, "Other.md": "# Other\n\nText.\n" } });
    await service.start();
    const first = await service.request("comment.post", { path: NOTE, selector: { quote: "budget" }, text: "1", agent: AGENT });
    await service.request("comment.post", { path: "Other.md", selector: { quote: "Text." }, text: "2", agent: AGENT });
    await service.request("comment.post", { path: NOTE, selector: { quote: "timeline" }, text: "3", agent: AGENT });
    await service.request("comment.state", { id: first.id, resolved: true, agent: AGENT, expectedHeads: first.comments[0].heads });
    const page1 = await service.request("comment.threads", { limit: 2 });
    assert.equal(page1.total, 3);
    assert.equal(page1.threads.length, 2);
    const page2 = await service.request("comment.threads", { limit: 2, cursor: page1.next });
    assert.equal(page2.threads.length, 1);
    assert.equal(new Set([...page1.threads, ...page2.threads].map(thread => thread.id)).size, 3);
    assert.equal((await service.request("comment.threads", { path: NOTE })).total, 2);
    assert.equal((await service.request("comment.threads", { state: "resolved" })).total, 1);
    assert.equal((await service.request("comment.threads", { writer: "human" })).total, 0);
    assert.equal((await service.request("comment.threads", { writer: "agent" })).total, 3);
    assert.equal((await service.request("comment.thread", { id: first.id })).thread.id, first.id);
  });
});

describe("comments in Orbit in Obsidian Personal: the store", () => {
  it("follows a renamed note, also into an Archive folder, and keeps the threads of a note that is gone; only Orbit's own folder takes no comments", async () => {
    const { app, plugin, service } = setup();
    const release = useEdition(personalAdapter(plugin));
    try {
      await service.start();
      const thread = await service.request("comment.post", { path: NOTE, selector: { quote: "budget" }, text: "?", agent: AGENT });
      app.put("Done/Plan.md", app.files.get(NOTE)); await app.vault.delete(app.vault.getAbstractFileByPath(NOTE));
      assert.equal(await service.moved({ path: "Done/Plan.md" }, NOTE), 1);
      const after = await service.thread(thread.id);
      assert.equal(after.path, "Done/Plan.md");
      assert.equal(after.anchor.status, "attached");
      assert.deepEqual(after.comments[0].changes.map(change => change.to), ["reanchored"]);
      app.put("Archive/Plan.md", app.files.get("Done/Plan.md")); await app.vault.delete(app.vault.getAbstractFileByPath("Done/Plan.md"));
      assert.equal(await service.moved({ path: "Archive/Plan.md" }, "Done/Plan.md"), 1, "a personal Archive folder takes comments");
      assert.equal((await service.thread(thread.id)).path, "Archive/Plan.md");
      const archived = await service.request("comment.post", { path: "Archive/Plan.md", selector: { quote: "timeline" }, text: "Still relevant?", agent: AGENT });
      assert.equal(archived.anchor.status, "attached");
      app.put("Orbit/Plan.md", app.files.get("Archive/Plan.md")); await app.vault.delete(app.vault.getAbstractFileByPath("Archive/Plan.md"));
      assert.equal(await service.moved({ path: "Orbit/Plan.md" }, "Archive/Plan.md"), 0, "Orbit's own folder takes no comments");
      const gone = await service.thread(thread.id);
      assert.equal(gone.path, "Archive/Plan.md");
      assert.equal(gone.document.state, "deleted");
      assert.equal(gone.anchor.detached, true);
      assert.notEqual(await codeOf(service.request("comment.post", { path: "Orbit/Plan.md", selector: { quote: "budget" }, text: "x", agent: AGENT })), "resolved");
    } finally { release(); }
  });

  it("keeps the threads of a note deleted and brought back, at its path or, after an archive move, at the path it had before, and finds them by an earlier path", async () => {
    const { app, plugin, service } = setup();
    const release = useEdition(personalAdapter(plugin));
    try {
      await service.start();
      const thread = await service.request("comment.post", { path: NOTE, selector: { quote: "budget" }, text: "Final?", agent: AGENT });
      const text = app.files.get(NOTE);
      await app.vault.delete(app.vault.getAbstractFileByPath(NOTE));
      assert.equal((await service.thread(thread.id)).document.state, "deleted");
      const listed = async document => (await service.request("comment.threads", { document })).threads.map(item => item.id);
      assert.deepEqual([await listed("live"), await listed("any"), await listed("deleted")], [[], [thread.id], [thread.id]], "an agent finds the threads of a note that is gone when it asks for them");
      app.put(NOTE, text);
      const back = await service.thread(thread.id);
      assert.deepEqual([back.path, back.document.state, back.anchor.status], [NOTE, "live", "attached"], "brought back at its path, from the trash, by Git or by Sync");
      app.put("Archive/Plan.md", text); await app.vault.delete(app.vault.getAbstractFileByPath(NOTE));
      assert.equal(await service.moved({ path: "Archive/Plan.md" }, NOTE), 1);
      const byEarlier = await service.request("comment.threads", { path: NOTE });
      assert.deepEqual(byEarlier.threads.map(item => [item.id, item.path]), [[thread.id, "Archive/Plan.md"]], "a path filter that names an earlier path finds the thread at its current path");
      await app.vault.delete(app.vault.getAbstractFileByPath("Archive/Plan.md")); app.put(NOTE, text);
      const restored = await service.thread(thread.id);
      assert.deepEqual([restored.path, restored.document.state, restored.anchor.status], [NOTE, "live", "attached"], "a restore by Git or Sync that brings the page back to its earlier path, without a rename here, finds it there");
      const byArchive = await service.request("comment.threads", { path: "Archive/Plan.md" });
      assert.deepEqual(byArchive.threads.map(item => [item.id, item.path]), [[thread.id, NOTE]]);
      assert.equal((await service.pathThreads(NOTE)).length, 1);
    } finally { release(); }
  });

  it("converges when two devices write at once and exchange their files in either order", async () => {
    const one = setup(), two = setup();
    await one.service.start();
    const thread = await one.service.request("comment.post", { path: NOTE, selector: { quote: "budget" }, text: "Start", agent: AGENT });
    for (const path of one.events()) two.app.files.set(path, one.app.files.get(path));
    await two.service.start();
    const heads = (await two.service.thread(thread.id)).comments[0].heads;
    await one.service.request("comment.reply", { threadId: thread.id, text: "From one", agent: AGENT, expectedHeads: heads });
    await two.service.request("comment.state", { id: thread.id, resolved: true, agent: AGENT, expectedHeads: heads });
    const copy = (from, to) => { for (const path of from.events()) if (!to.app.files.has(path)) to.app.files.set(path, from.app.files.get(path)); };
    copy(one, two); copy(two, one);
    const reread = async side => { const store = new CommentStore(side.app); await store.load(); return store; };
    const [a, b] = await Promise.all([reread(one), reread(two)]);
    const summary = store => store.list().map(record => [record.id, record.heads.join(","), JSON.stringify(record.values), JSON.stringify(record.conflicts)]).sort();
    assert.deepEqual(summary(a), summary(b));
    assert.equal(a.list().length, 2);
    assert.equal(a.get(thread.id).values.resolved, true);
  });

  it("marks a field that two devices changed to different values as a conflict, and a change over both heads resolves it", () => {
    const at = minute => new Date(Date.UTC(2026, 11, 3, 10, minute)).toISOString();
    const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", anchor = { kind: "document", path: NOTE, documentKey: "", documentHash: "a".repeat(64), textHash: "a".repeat(64), from: 0, to: 0, quote: "", prefix: "", suffix: "" };
    const origin = { version: { hash: "b".repeat(64), blob: "c".repeat(40) }, state: "document", quote: "", length: 0, from: 0, to: 0, line: 0, endLine: 0, headings: [], block: "document" };
    const genesis = { schema: 1, id: "10000000-0000-4000-8000-000000000001", entity: "comment", entityId: id, at: at(0), parents: [], patch: { documentId: id, text: "Hello", resolved: false, deleted: false, anchor, origin, authors: ["me"] } };
    const left = { schema: 1, id: "10000000-0000-4000-8000-000000000002", entity: "comment", entityId: id, at: at(1), parents: [genesis.id], patch: { text: "Left", authors: ["me"] } };
    const right = { schema: 1, id: "10000000-0000-4000-8000-000000000003", entity: "comment", entityId: id, at: at(2), parents: [genesis.id], patch: { text: "Right", authors: ["me"] } };
    for (const event of [genesis, left, right]) validateEvent(event);
    const split = fold(id, [right, genesis, left]);
    assert.deepEqual(split.heads, [left.id, right.id].sort());
    assert.deepEqual(split.conflicts.text, [{ id: left.id, at: left.at, value: "Left" }, { id: right.id, at: right.at, value: "Right" }], "each version with its time, as the comment's form shows them");
    const merge = { schema: 1, id: "10000000-0000-4000-8000-000000000004", entity: "comment", entityId: id, at: at(3), parents: [left.id, right.id], patch: { text: "Merged", authors: ["me"] } };
    const joined = fold(id, [genesis, left, right, merge]);
    assert.deepEqual(joined.heads, [merge.id]);
    assert.deepEqual(joined.conflicts, {});
    assert.equal(joined.values.text, "Merged");
    assert.equal(fold(id, [genesis, merge]).held, "missing-parent");
  });

  it("keeps the change of each device when one resolves a thread and the other renames its note, also after the next change", () => {
    const moved = { ...WHOLE, path: "Done/Plan.md" };
    const resolved = eventOf(1, [0], { resolved: true }), renamed = eventOf(2, [0], { anchor: moved });
    for (const events of [[FIRST, resolved, renamed], [renamed, FIRST, resolved]]) {
      const both = fold(THREAD, events);
      assert.deepEqual([both.values.resolved, both.values.anchor.path, both.conflicts], [true, "Done/Plan.md", {}]);
    }
    for (const parents of [[1, 2], [2, 1]]) {
      const next = fold(THREAD, [FIRST, resolved, renamed, eventOf(3, parents, { text: "Hello again" })]);
      assert.deepEqual([next.values.resolved, next.values.anchor.path, next.values.text], [true, "Done/Plan.md", "Hello again"]);
    }
  });

  it("takes the later change of a field also when the clock of the device that wrote the earlier one was ahead", () => {
    const ahead = eventOf(50, [0], { resolved: true }), later = eventOf(10, [50], { resolved: false });
    const record = fold(THREAD, [later, ahead, FIRST]);
    assert.deepEqual([record.values.resolved, record.heads, record.conflicts], [false, [later.id], {}]);
  });

  it("takes the newest name when two devices rename a note differently, so the person can still answer the thread", () => {
    const one = eventOf(1, [0], { anchor: { ...WHOLE, path: "One.md" } }), two = eventOf(2, [0], { anchor: { ...WHOLE, path: "Two.md" } });
    const record = fold(THREAD, [two, FIRST, one]);
    assert.deepEqual([record.values.anchor.path, record.conflicts, record.heads.length], ["Two.md", {}, 2]);
  });

  it("asks the person when one device deletes a comment while the other edits its text, instead of hiding the edit", () => {
    const edited = eventOf(1, [0], { text: "Hello, please read" }), removed = eventOf(2, [0], { deleted: true });
    const record = fold(THREAD, [FIRST, edited, removed]);
    assert.deepEqual(record.conflicts.deleted.map(version => version.value), [false, true]);
    assert.equal(record.values.text, "Hello, please read");
    assert.deepEqual(fold(THREAD, [FIRST, edited, eventOf(2, [1], { deleted: true })]).conflicts, {}, "a deletion after the edit is a plain deletion");
  });

  it("keeps the whole chosen structure of a comment when its note is renamed, and drops the range of a passage that was replaced", async () => {
    const { app, service } = setup();
    await service.start();
    const { id } = await service.request("comment.post", { path: NOTE, selector: { block: { kind: "code" } }, text: "Why 1?", agent: AGENT });
    app.put("Done/Plan.md", TEXT); await app.vault.delete(app.vault.getAbstractFileByPath(NOTE));
    await service.moved({ path: "Done/Plan.md" }, NOTE);
    const { anchor, range } = service.rootOf(id).values;
    assert.deepEqual([anchor.path, range?.mode, range?.anchor], ["Done/Plan.md", "structure", anchorHash(anchor)]);
    const elsewhere = { ...anchor, from: 0, to: 6, quote: "# Plan", prefix: "", suffix: TEXT.slice(6, 70) };
    await service.store.append(id, { anchor: elsewhere, authors: ["me"] }, { parents: service.rootOf(id).heads });
    assert.equal(service.rootOf(id).values.range, undefined);
  });

  it("shows a comment whose file arrives while the comments are being read for the first time", async () => {
    const other = setup();
    await other.service.start();
    const { id } = await other.service.request("comment.post", { path: NOTE, selector: { quote: "budget" }, text: "From the other device", agent: AGENT });
    const [arriving] = other.events(), { app, service } = setup();
    app.files.set("Orbit/data/comments/2026-12/notes.txt", "stray");
    const list = app.vault.adapter.list;
    let arrive;
    app.vault.adapter.list = async dir => {
      const found = await list(dir);
      if (dir.endsWith("2026-12")) { app.files.set(arriving, other.app.files.get(arriving)); arrive = service.store.fileChanged(arriving); }
      return found;
    };
    await service.start();
    await arrive;
    assert.equal(service.rootOf(id)?.values.text, "From the other device");
  });

  it("reads a comment file again that another program held for a moment, and keeps the comments it knows meanwhile", async () => {
    const { app, plugin, service, events } = setup();
    await service.start();
    const { id } = await service.request("comment.post", { path: NOTE, selector: { quote: "budget" }, text: "Kept", agent: AGENT });
    const [path] = events(), read = app.vault.adapter.read;
    app.vault.adapter.read = async p => { if (p === path) throw failing("EBUSY"); return read(p); };
    await service.store.fileChanged(path, false, { reread: true });
    assert.equal(service.rootOf(id)?.values.text, "Kept", "a known comment stays while its file is locked");
    const fresh = new CommentService(plugin);
    await fresh.start();
    assert.deepEqual([fresh.rootOf(id), fresh.setAside().map(item => item.reason)], [null, ["EBUSY"]]);
    app.vault.adapter.read = read;
    await fresh.store.readAgain();
    assert.deepEqual([fresh.rootOf(id)?.values.text, fresh.setAside()], ["Kept", []]);
    service.dispose(); fresh.dispose();
  });

  it("reads the comments again by itself when their folder cannot be listed at the start", async t => {
    const { app, plugin, service } = setup();
    await service.start();
    const { id } = await service.request("comment.post", { path: NOTE, selector: { quote: "budget" }, text: "Kept", agent: AGENT });
    const fresh = new CommentService(plugin), { list } = app.vault.adapter, seen = [];
    t.mock.timers.enable({ apis: ["setTimeout"] });
    app.vault.adapter.list = async () => { throw failing("EPERM"); };
    fresh.subscribe(detail => seen.push(detail.loaded));
    const started = fresh.start(), turns = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
    await turns();
    t.mock.timers.tick(2000);
    await turns();
    assert.deepEqual([fresh.healthy(), seen], [false, []]);
    app.vault.adapter.list = list;
    t.mock.timers.tick(10000);
    await started;
    assert.deepEqual([fresh.rootOf(id)?.values.text, seen], ["Kept", [true]]);
    fresh.dispose();
  });

  it("writes a comment although its file is locked for a moment, and leaves nothing behind when the disk refuses it", async () => {
    const { app, service, events } = setup();
    await service.start();
    const { rename, write } = app.vault.adapter, waits = [];
    service.store.sleep = async ms => { waits.push(ms); };
    let refusals = 2;
    app.vault.adapter.rename = async (from, to) => { if (refusals-- > 0) throw failing("EPERM"); return rename(from, to); };
    const post = text => service.request("comment.post", { path: NOTE, selector: { quote: "budget" }, text, agent: AGENT });
    await post("Second try");
    assert.deepEqual([events().length, waits], [1, [50, 200]]);
    app.vault.adapter.write = async (path, text) => { await write(path, text.slice(0, 10)); throw failing("ENOSPC", "disk full"); };
    assert.equal(await codeOf(post("No room")), "ENOSPC");
    assert.equal(events().length, 1, "no half-written file stays");
    app.vault.adapter.write = write;
    await post("Room again");
    assert.equal(events().length, 2);
  });

  it("sets aside a broken file or one of a newer build, loads every other record, and holds a guarded reply only while a set-aside file may be that reply", async () => {
    const { app, service } = setup();
    await service.start();
    const thread = await service.request("comment.post", { path: NOTE, selector: { quote: "budget" }, text: "Kept", agent: AGENT });
    app.files.set("Orbit/data/comments/2026-12/20000000-0000-4000-8000-000000000001.json", "{ not json");
    app.files.set("Orbit/data/comments/2026-12/20000000-0000-4000-8000-000000000002.json", JSON.stringify({ schema: 2, id: "20000000-0000-4000-8000-000000000002", entityId: "20000000-0000-4000-8000-000000000003" }));
    app.files.set("Orbit/data/comments/2026-12/notes.txt", "stray");
    const fresh = new CommentService(recordPlugin(app));
    await fresh.start();
    assert.equal((await fresh.thread(thread.id)).comments[0].body, "Kept");
    assert.deepEqual(fresh.setAside().map(item => item.reason).sort(), ["INVALID_EVENT", "NEWER_BUILD"]);
    for (const path of ["Orbit/data/comments/2026-12", "Orbit/data/comments/2026-12/notes.txt", "Orbit/data/comments/2026-12/.buffer.json.part"])
      assert.equal(await fresh.store.fileChanged(path), false);
    assert.equal(fresh.setAside().length, 2);
    const heads = (await fresh.thread(thread.id)).comments[0].heads, source = await fresh.select({ path: NOTE, selector: { document: true } });
    const guarded = { threadId: thread.id, requestId: "30000000-0000-4000-8000-000000000001", text: "Guarded", agent: AGENT,
      expectedHeads: heads, expectedTopicHeads: heads, expectedSourceHash: source.documentHash };
    assert.equal(await codeOf(fresh.request("comment.reply", guarded)), "CONFLICT");
    const broken = "Orbit/data/comments/2026-12/20000000-0000-4000-8000-000000000001.json";
    app.files.delete(broken);
    await fresh.store.fileChanged(broken, true);
    assert.deepEqual(fresh.setAside().map(item => [item.reason, item.entityId]), [["NEWER_BUILD", "20000000-0000-4000-8000-000000000003"]]);
    assert.equal((await fresh.request("comment.reply", guarded)).comments.length, 2);
  });
});

describe("comments in Orbit in Obsidian Personal: notes that move or cannot be read", () => {
  const rename = (app, from, to) => { app.put(to, app.files.get(from)); app.files.delete(from); return app.vault.adapter.remove(from); };
  const post = (service, path = NOTE, quote = "budget") => service.request("comment.post", { path, selector: { quote }, text: "Final?", agent: AGENT });

  it("goes with its note at the second rename too, although another note has the first name by then", async () => {
    const { app, service } = setup();
    await service.start();
    const { id } = await post(service);
    await rename(app, NOTE, "Notes/Last year.md");
    await service.moved({ path: "Notes/Last year.md" }, NOTE);
    app.put(NOTE, "# This year\n\nAnother budget.\n");
    await rename(app, "Notes/Last year.md", "Old/Last year.md");
    assert.equal(await service.moved({ path: "Old/Last year.md" }, "Notes/Last year.md"), 1);
    assert.equal((await service.thread(id)).path, "Old/Last year.md");
    assert.deepEqual(await service.pathThreads(NOTE), []);
  });

  it("writes one change for each thread when a folder is renamed and Obsidian also reports every note in it", async () => {
    const { app, service, events } = setup();
    await service.start();
    const { id } = await post(service);
    await rename(app, NOTE, "Work/Plan.md");
    await Promise.all([service.moved({ path: "Work" }, "Notes"), service.moved({ path: "Work/Plan.md" }, NOTE)]);
    assert.deepEqual([service.pathOf(service.rootOf(id)), service.rootOf(id).heads.length, events().length], ["Work/Plan.md", 1, 2]);
  });

  it("moves the other threads of a note when the change of one cannot be written", async () => {
    const { app, service } = setup();
    await service.start();
    const [first, second] = [await post(service), await post(service, NOTE, "timeline")], append = service.store.append;
    service.store.append = function (id, ...rest) { return id === first.id ? Promise.reject(failing("ENOSPC")) : append.call(this, id, ...rest); };
    await rename(app, NOTE, "Plan.md");
    assert.equal(await service.moved({ path: "Plan.md" }, NOTE), 1);
    assert.equal((await service.thread(second.id)).path, "Plan.md");
  });

  it("follows a rename that comes before the comments have been read", async () => {
    const { app, plugin, service } = setup();
    await service.start();
    const { id } = await post(service), fresh = new CommentService(plugin);
    await rename(app, NOTE, "Plan.md");
    const moved = fresh.moved({ path: "Plan.md" }, NOTE);
    await fresh.start();
    assert.equal(await moved, 1);
    assert.equal((await fresh.thread(id)).path, "Plan.md");
  });

  it("puts a comment on the note although the note is renamed while the comment is being written", async () => {
    const { app, service } = setup();
    await service.start();
    const file = app.vault.getAbstractFileByPath(NOTE), write = app.vault.adapter.write;
    let renamed = null;
    app.vault.adapter.write = async (path, text) => {
      if (!renamed) {
        app.put("Plan.md", app.files.get(NOTE)); app.files.delete(NOTE);
        file.path = "Plan.md";
        app.vault.getAbstractFileByPath = p => (p === "Plan.md" ? file : null);
        renamed = service.moved(file, NOTE);
      }
      return write(path, text);
    };
    const thread = await post(service);
    await renamed;
    assert.deepEqual([thread.path, thread.document.state, thread.anchor.status], ["Plan.md", "live", "attached"]);
  });

  it("says that a thread waits, not that its note is gone, while the note cannot be read, and refuses a reply with that reason", async () => {
    const { app, service } = setup({ files: { [NOTE]: TEXT, "Other.md": "# Other\n\nText.\n" } });
    await service.start();
    const { id, comments } = await post(service);
    await post(service, "Other.md", "Text.");
    const cachedRead = app.vault.cachedRead;
    app.vault.cachedRead = async file => { if (file.path === NOTE) throw failing("EBUSY"); return cachedRead(file); };
    const { threads } = await service.request("comment.threads", {});
    assert.deepEqual(threads.map(thread => [thread.path, thread.document.state, thread.anchor.status]).sort(), [[NOTE, "live", "pending"], ["Other.md", "live", "attached"]]);
    assert.equal(await codeOf(service.request("comment.reply", { threadId: id, text: "Yes.", agent: AGENT, expectedHeads: comments[0].heads })), "NOT_READY");
  });

  it("lists every other thread when the place of one cannot be worked out", async () => {
    const { service, plugin } = setup();
    await service.start();
    const [broken, fine] = [await post(service), await post(service, NOTE, "timeline")], resolve = service.resolveLocation;
    service.resolveLocation = function (root, ...rest) { if (root.id === broken.id) throw new TypeError("no place"); return resolve.call(this, root, ...rest); };
    const { threads } = await service.request("comment.threads", {});
    assert.deepEqual(new Map(threads.map(thread => [thread.id, thread.anchor.status])), new Map([[fine.id, "attached"], [broken.id, "pending"]]));
    assert.deepEqual(plugin.warnings.map(warning => warning.event), ["comments.place-failed"]);
  });

  it("remembers the line of a lost passage, so the note opens there", async () => {
    const { app, service } = setup();
    await service.start();
    const { id } = await post(service, NOTE, "First paragraph about the budget.");
    app.put(NOTE, "# Plan\n\nNothing alike stands here.\n\nSecond paragraph about the timeline.\n");
    const { anchor } = await service.thread(id);
    assert.deepEqual([anchor.detached, anchor.lastLine], [true, 3]);
  });

  it("tells the person in the language of the interface why a reply was refused, with the code for programs", async () => {
    const { service } = setup();
    await service.start();
    const { id } = await post(service), stale = ["00000000-0000-4000-8000-000000000000"];
    registerCatalogs([require("../plugins/orbit-personal/src/catalog.js")]);
    configureI18n(() => "zh-CN");
    try {
      await assert.rejects(service.personReply({ threadId: id, text: "好的", expectedHeads: stale }), { code: "CONFLICT", message: "你要回复的评论刚刚有变化，请看过最新内容后再回复。" });
      await assert.rejects(service.reveal({ topicId: stale[0] }), { code: "NOT_FOUND", message: "找不到这组评论。" });
    } finally { configureI18n(() => "en"); }
  });
});
