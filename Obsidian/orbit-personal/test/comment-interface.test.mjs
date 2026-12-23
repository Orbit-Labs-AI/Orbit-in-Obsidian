import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { requireWithObsidian } from "./helpers/obsidian.mjs";
import { memoryApp, recordPlugin } from "./helpers/memory-vault.mjs";

const require = requireWithObsidian(import.meta.url);
const { CommentService } = require("../plugins/orbit-personal/src/comment-service.js");
const { CommentInterface, personalAdapter } = require("../plugins/orbit-personal/src/comment-interface.js");
const { useEdition } = require("../../orbit-core/comments/edition");
const { digest } = require("../../orbit-core/markdown/markdown");
const { normalized } = require("../../orbit-core/collab/comment-anchor");

const AGENT = Object.freeze({ harness: "Claude Code", model: "Opus 5.5" });
const NOTE = "Notes/Plan.md";
const TEXT = "# Plan\n\nFirst paragraph about the budget.\n\nSecond paragraph about the timeline.\n\n```js\nconst total = 1;\n```\n";

async function setup() {
  const app = memoryApp();
  app.vault.adapter.rename = async (from, to) => { app.files.set(to, app.files.get(from)); app.files.delete(from); };
  app.put(NOTE, TEXT);
  app.workspace.trigger ||= () => {};
  app.workspace.getLeavesOfType ||= () => [];
  const plugin = recordPlugin(app);
  plugin.registerEvent ||= () => {};
  plugin.commentService = new CommentService(plugin);
  let now = Date.UTC(2026, 11, 3, 10);
  plugin.commentService.store.now = () => new Date(now += 1000);
  await plugin.commentService.start();
  plugin.commentInterface = new CommentInterface(plugin);
  return { app, plugin, ui: plugin.commentInterface, store: plugin.commentService.store };
}
const offsets = quote => { const text = normalized(TEXT), from = text.indexOf(quote); return { from, to: from + quote.length }; };
const failure = async promise => { try { await promise; return "resolved"; } catch (error) { return error.code || error.message; } };

describe("the comment interface of Orbit in Obsidian Personal (the core's comment API)", () => {
  it("captures a selection and saves the person's comment with the passage's range and origin, naming only the person", async () => {
    const { ui, store } = await setup();
    const { from, to } = offsets("First paragraph about the budget.");
    assert.equal(await failure(ui.capture({ path: NOTE, expectedHash: "0".repeat(64), from, to })), "CONFLICT");
    assert.equal(await failure(ui.capture({ path: NOTE, expectedHash: digest(TEXT), from, to: 9999 })), "INVALID_ARGUMENT");
    assert.equal(await failure(ui.capture({ path: "Missing.md", expectedHash: digest(TEXT), from, to })), "NOT_FOUND");
    const anchor = await ui.capture({ path: NOTE, expectedHash: digest(TEXT), from, to });
    assert.equal(anchor.quote, "First paragraph about the budget.");
    const { id } = await ui.add({ topicKind: "document", anchor, text: "The budget looks fine.", expectedSourceHash: digest(TEXT), expectedTopicHeads: [] });
    const record = store.get(id);
    assert.deepEqual(record.values.authors, ["me"]);
    assert.equal(record.values.agent, undefined);
    assert.equal(record.values.owner, "me");
    assert.equal(record.values.range.mode, "text");
    assert.equal(record.values.origin.state, "range");
    assert.equal(ui.attribution(record), null);
  });

  it("places threads by note: document, location, topicsOn, query and the revision a write needs", async () => {
    const { ui, plugin } = await setup();
    const thread = await plugin.commentService.request("comment.post", { path: NOTE, selector: { quote: "Second paragraph about the timeline." }, text: "Is it final?", agent: AGENT });
    assert.equal(ui.location(thread.id).status, "pending");
    await ui.refresh();
    assert.equal(ui.document(NOTE).documentHash, digest(TEXT));
    const location = ui.location(thread.id);
    assert.equal(location.status, "attached");
    assert.equal(location.path, NOTE);
    assert.equal(normalized(TEXT).slice(location.from, location.to), "Second paragraph about the timeline.");
    assert.deepEqual(ui.topicsOn(NOTE), [thread.id]);
    assert.deepEqual(ui.query({ path: NOTE }).map(topic => [topic.kind, topic.id, topic.resolved]), [["document", thread.id, false]]);
    const revision = ui.revision("document", thread.id);
    assert.deepEqual(revision.expectedTopicHeads, plugin.commentService.store.get(thread.id).heads);
    assert.equal(revision.expectedSourceHash, digest(TEXT));
    assert.equal(ui.canWrite("document", thread.id), true);
    assert.equal(ui.canWrite("task", thread.id), false);
    assert.deepEqual(ui.attribution(plugin.commentService.store.get(thread.id)), { authors: ["agent"], agent: AGENT }, "an agent's tags never carry the person");
  });

  it("replies, edits, resolves and deletes as the person with the heads it read, and refuses stale heads", async () => {
    const { ui, store } = await setup();
    assert.equal(await failure(ui.capture({ path: NOTE, expectedHash: digest(TEXT), ...offsets("const total = 1;"), mode: "structure" })), "Select a whole structure: a paragraph, a list, an item, a code block, a table, a callout, a heading with its section, an image or a formula.");
    const anchor = await ui.capture({ path: NOTE, expectedHash: digest(TEXT), ...offsets("```js\nconst total = 1;\n```"), mode: "structure" });
    const { id } = await ui.add({ topicKind: "document", anchor, text: "About the code.", expectedTopicHeads: [] });
    assert.equal(store.get(id).values.range.mode, "structure");
    const root = store.get(id);
    assert.equal(await failure(ui.add({ topicKind: "document", topicId: id, text: "Late.", expectedTopicHeads: ["0".repeat(36)] })), "CONFLICT");
    const reply = await ui.add({ topicKind: "document", topicId: id, parentId: id, text: "Agreed.", expectedTopicHeads: root.heads });
    assert.deepEqual(store.get(reply.id).values.authors, ["me"]);
    assert.equal(store.get(reply.id).values.parentId, id);
    await ui.edit(reply.id, { text: "Agreed, thanks." }, { expectedHeads: store.get(reply.id).heads });
    assert.equal(store.get(reply.id).values.text, "Agreed, thanks.");
    assert.equal(await failure(ui.edit(reply.id, { text: "Again." }, { expectedHeads: reply.heads })), "CONFLICT");
    assert.equal(await failure(ui.edit(reply.id, { resolved: true }, { expectedHeads: store.get(reply.id).heads })), "INVALID_ARGUMENT");
    await ui.resolve(id, true, { expectedHeads: store.get(id).heads });
    assert.equal(store.get(id).values.resolved, true);
    assert.equal(await failure(ui.resolve(reply.id, true, { expectedHeads: store.get(reply.id).heads })), "NOT_FOUND");
    assert.equal(await failure(ui.add({ topicKind: "document", topicId: id, parentId: id, text: "Too late.", expectedTopicHeads: store.get(id).heads })), "CONFLICT", "a resolved thread takes no reply until it is open again");
    await ui.remove(reply.id, { expectedHeads: store.get(reply.id).heads });
    assert.equal(store.get(reply.id).values.deleted, true);
    assert.deepEqual(store.get(reply.id).values.authors, ["me"]);
  });

  it("writes a comment or a reply that is sent again under its ID only once, also after a restart", async () => {
    const { plugin, ui, store } = await setup();
    const id = "11111111-1111-4111-8111-111111111111", replyId = "22222222-2222-4222-8222-222222222222";
    const anchor = await ui.capture({ path: NOTE, expectedHash: digest(TEXT), ...offsets("First paragraph about the budget.") });
    const comment = { id, topicKind: "document", anchor, text: "Final?", expectedTopicHeads: [] };
    assert.deepEqual((await Promise.all([ui.add(comment), ui.add(comment)])).map(item => item.id), [id, id]);
    const reply = { id: replyId, topicKind: "document", topicId: id, parentId: id, text: "Yes.", expectedTopicHeads: store.get(id).heads };
    await ui.add(reply);
    plugin.commentService = new CommentService(plugin);
    await plugin.commentService.start();
    const later = new CommentInterface(plugin);
    assert.equal((await later.add(reply)).id, replyId);
    assert.deepEqual(plugin.commentService.store.list().map(record => [record.id, record.history.length]).sort(), [[id, 1], [replyId, 1]]);
    ui.dispose(); later.dispose();
  });

  it("refuses a reply to a comment that changed after the person began to answer it", async () => {
    const { ui, store } = await setup();
    const anchor = await ui.capture({ path: NOTE, expectedHash: digest(TEXT), from: 0, to: 0 });
    const { id } = await ui.add({ topicKind: "document", anchor, text: "Question", expectedTopicHeads: [] });
    const first = await ui.add({ topicKind: "document", topicId: id, parentId: id, text: "Tuesday?", expectedTopicHeads: store.get(id).heads });
    await ui.edit(first.id, { text: "Wednesday?" }, { expectedHeads: first.heads });
    const answer = expectedParentHeads => ui.add({ topicKind: "document", topicId: id, parentId: first.id, text: "Fine.", expectedTopicHeads: store.get(id).heads, expectedParentHeads });
    assert.equal(await failure(answer(first.heads)), "CONFLICT");
    assert.equal(await failure(answer(store.get(first.id).heads)), "resolved");
    ui.dispose();
  });

  it("keeps a reply valid that was begun before its note was renamed, and refuses it after a real change of the thread", async () => {
    const { app, plugin, ui, store } = await setup();
    const thread = await plugin.commentService.request("comment.post", { path: NOTE, selector: { quote: "First paragraph about the budget." }, text: "Final?", agent: AGENT });
    const { expectedTopicHeads } = ui.revision("document", thread.id), begun = [...expectedTopicHeads];
    app.put("Plan.md", TEXT); await app.vault.delete(app.vault.getAbstractFileByPath(NOTE));
    await plugin.commentService.moved({ path: "Plan.md" }, NOTE);
    assert.deepEqual(ui.revision("document", thread.id).expectedTopicHeads, begun, "a rename is no news for the person who writes");
    assert.equal(await failure(ui.add({ topicKind: "document", topicId: thread.id, text: "Yes.", expectedTopicHeads: begun, expectedParentHeads: begun })), "resolved");
    await ui.edit(thread.id, { text: "Is it final?" }, { expectedHeads: store.get(thread.id).heads });
    assert.equal(await failure(ui.add({ topicKind: "document", topicId: thread.id, text: "Yes!", expectedTopicHeads: begun })), "CONFLICT");
    ui.dispose();
  });

  it("says that a comment waits for its place while its note is newer than the place, so its mark stays meanwhile", async () => {
    const { app, plugin, ui } = await setup();
    const { id } = await plugin.commentService.request("comment.post", { path: NOTE, selector: { quote: "First paragraph about the budget." }, text: "Final?", agent: AGENT });
    await ui.refresh();
    app.put(NOTE, `Intro.\n\n${TEXT}`);
    await ui.readDocument(NOTE);
    assert.deepEqual(ui.location(id), { status: "pending", path: NOTE });
    await ui.refresh();
    assert.equal(ui.location(id).line, 4);
    ui.dispose();
  });

  it("keeps the places of comments while their note cannot be read, and places the others", async () => {
    const { app, plugin, ui } = await setup();
    app.put("Other.md", "# Other\n\nAnother sentence to comment on.\n");
    const ask = (path, quote) => plugin.commentService.request("comment.post", { path, selector: { quote }, text: "?", agent: AGENT });
    const held = await ask(NOTE, "budget"), other = await ask("Other.md", "Another sentence to comment on.");
    await ui.refresh();
    const before = ui.location(held.id), { cachedRead } = app.vault;
    app.vault.cachedRead = async file => { if (file.path === NOTE) throw Object.assign(new Error("locked"), { code: "EBUSY" }); return cachedRead(file); };
    app.put("Other.md", "# Other\n\nMore.\n\nAnother sentence to comment on.\n");
    await ui.refresh();
    await ui.readDocument(NOTE);
    assert.ok(ui.location(held.id) === before, "the place is kept");
    assert.ok(ui.document(NOTE), "the note still takes comments");
    assert.equal(ui.location(other.id).line, 4);
    ui.dispose();
  });

  it("offers to take back a deletion for eight seconds and ends the offer by itself", async t => {
    const { plugin, ui, store } = await setup();
    t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.UTC(2026, 11, 3, 12) });
    store.now = () => new Date();
    const { id } = await plugin.commentService.request("comment.post", { path: NOTE, selector: { document: true }, text: "Oops", agent: AGENT });
    assert.equal(ui.pendingUndo([id]), null);
    await ui.remove(id, { expectedHeads: store.get(id).heads });
    assert.equal(ui.pendingUndo([id]).id, id);
    const { locationsVersion } = ui;
    t.mock.timers.tick(8100);
    assert.equal(ui.pendingUndo([id]), null);
    assert.ok(ui.locationsVersion > locationsVersion, "the interface draws again when the offer ends");
    await ui.undo(id);
    assert.equal(store.get(id).values.deleted, false);
    ui.dispose();
  });

  it("finds a thread again when its note comes back: a created file on a thread's path refreshes the places", async () => {
    const { app, plugin, ui } = await setup();
    const thread = await plugin.commentService.request("comment.post", { path: NOTE, selector: { quote: "First paragraph about the budget." }, text: "Final?", agent: AGENT });
    await ui.refresh();
    assert.equal(ui.location(thread.id).status, "attached");
    await app.vault.delete(app.vault.getAbstractFileByPath(NOTE));
    await ui.refresh();
    assert.equal(ui.location(thread.id).status, "deleted");
    assert.deepEqual(ui.topicsOn(NOTE), []);
    app.put(NOTE, TEXT);
    assert.equal(ui.created("Notes/Other.md"), false, "a note without threads changes nothing");
    assert.equal(ui.created(NOTE), true);
    await ui.refresh();
    assert.equal(ui.location(thread.id).status, "attached");
    assert.deepEqual(ui.topicsOn(NOTE), [thread.id]);
    ui.dispose();
  });

  it("gives the core a Personal adapter: no people texts, no Board, the history page, settings under one key, hidden paths", async () => {
    const { plugin } = await setup();
    const saved = [];
    plugin.settings = { comments: { margin: true } };
    plugin.updateSettings = async patch => { saved.push(patch); };
    plugin.openHistory = path => `history:${path}`;
    const adapter = personalAdapter(plugin);
    assert.equal(adapter.edition, "personal");
    assert.equal(adapter.board, false);
    assert.equal(adapter.purge, false, "a comment is never removed, so there is no permanent deletion");
    assert.equal(adapter.text("replying-to"), "");
    assert.equal(adapter.text("service-missing"), undefined, "the core's neutral default is kept");
    assert.equal(adapter.can("edit", null, ""), true);
    assert.equal(adapter.openHistory(NOTE), `history:${NOTE}`);
    assert.deepEqual(adapter.loadSettings(), { margin: true });
    await adapter.saveSettings({ margin: false, marginWidth: 320 });
    assert.deepEqual(saved, [{ comments: { margin: false, marginWidth: 320 } }]);
    assert.equal(adapter.store, "Orbit");
    assert.equal("archived" in adapter || "excluded" in adapter, false, "the edition leaves the folder rules to the store folder");
    const release = useEdition(adapter);
    try {
      assert.equal(adapter.hidden("Archive/Old.md"), false, "a personal Archive folder takes comments");
      assert.equal(adapter.hidden("Private/Diary.md"), false);
      assert.equal(adapter.hidden("Orbit/任务.md"), true);
      assert.equal(adapter.hidden(NOTE), false);
    } finally { release(); }
    const api = adapter.service();
    assert.equal(api.version, 1);
    assert.equal(api.comments.version, 1);
    assert.equal(api.getActor(), "me");
    assert.deepEqual(api.list("task"), []);
    plugin.disposed = true;
    assert.equal(adapter.service(), null);
  });

  it("has Chinese for the sentences that the shared comment code and the history page choose while they run", () => {
    const { DEFAULT_TEXTS } = require("../../orbit-core/comments/edition");
    const words = Object.assign({}, ...["comments-ui", "history"].map(name => require(`../../orbit-core/locales/personal/${name}`)), require("../plugins/orbit-personal/src/catalog.js"));
    const shown = [...["service-missing", "attention", "outside", "range-denied", "delete-missing"].map(key => DEFAULT_TEXTS[key]),
      "Nothing changed since you last looked.", "Nothing changed in the last 7 days."];
    assert.deepEqual(shown.filter(text => !Object.hasOwn(words, text)), []);
    assert.deepEqual(shown.map(text => words[text]).filter(text => /团队|成员|作者|讨论|权限/.test(text)), []);
  });

  it("refreshes and follows rewritten paragraphs through registered history source (BUG-282)", async () => {
    const { app, plugin, ui } = await setup();
    const { blobId } = require("../../orbit-core/collab/comment-origin.js");
    const { registerHistorySource } = require("../../orbit-core/collab/history-source.js");
    const orig = "# Plan\n\nThe quick brown fox jumps over the lazy dog.\n\nEnd.\n";
    const mid = "# Plan\n\nThe quick brown fox leaps over the sleepy dog.\n\nEnd.\n";
    const now = "# Plan\n\nA quick brown fox leaps over the sleepy old dog today.\n\nEnd.\n";
    app.put(NOTE, orig);
    const thread = await plugin.commentService.request("comment.post", {
      path: NOTE,
      selector: { quote: "The quick brown fox jumps over the lazy dog." },
      text: "Track this paragraph",
      agent: AGENT,
    });
    const unreg = registerHistorySource(app, {
      async versions(path, query, opts = {}) {
        if (path !== NOTE) return null;
        if (opts.after === "git:c2") return { base: { id: "git:c0" }, start: { id: "git:c2", text: now }, versions: [], more: false, total: 2 };
        return {
          base: { id: "git:c0", text: orig, nearest: false },
          start: null,
          versions: [
            { id: "git:c1", text: mid, at: "2026-12-02T00:00:00Z" },
            { id: "git:c2", text: now, at: "2026-12-03T00:00:00Z" },
          ],
          more: false,
          total: 2,
          blob: blobId(orig),
        };
      },
    });
    try {
      app.put(NOTE, now);
      await ui.refresh();
      await plugin.commentService.follower.idle();
      await ui.refresh();
      const loc = ui.location(thread.id);
      assert.ok(loc.status === "attached" || loc.status === "moved", `expected attached/moved, got ${loc.status}`);
      assert.equal(loc.follow?.state, "followed");
      assert.equal(loc.follow?.changed, true);
      assert.equal(now.slice(loc.from, loc.to), "A quick brown fox leaps over the sleepy old dog today.");
    } finally {
      unreg();
      ui.dispose();
    }
  });

  it("notifies listeners via changed() on anchor follow catch-up, disposes follower, and retries CommentStore.load after error (P0-3, P2-5)", async () => {
    const { app, plugin, ui } = await setup();
    const { CommentStore } = require("../plugins/orbit-personal/src/comment-store.js");
    const { blobId } = require("../../orbit-core/collab/comment-origin.js");
    const { registerHistorySource } = require("../../orbit-core/collab/history-source.js");
    const orig = "# Spec\n\nAlpha beta gamma delta epsilon zeta.\n";
    const now = "# Spec\n\nAlpha beta gamma delta epsilon eta theta.\n";
    app.put(NOTE, orig);
    await plugin.commentService.request("comment.post", {
      path: NOTE,
      selector: { quote: "Alpha beta gamma delta epsilon zeta." },
      text: "Check anchor follow notification",
      agent: AGENT,
    });
    const followEvents = [];
    const unsub = plugin.commentService.subscribe(ev => { if (ev?.follow) followEvents.push(ev); });
    const unreg = registerHistorySource(app, {
      async versions(path, _q, opts = {}) {
        if (path !== NOTE) return null;
        if (opts.after === "git:c1") return { base: { id: "git:c0" }, start: { id: "git:c1", text: now }, versions: [], more: false, total: 1 };
        return {
          base: { id: "git:c0", text: orig, nearest: false },
          start: null,
          versions: [{ id: "git:c1", text: now, at: "2026-12-03T00:00:00Z" }],
          more: false,
          total: 1,
          blob: blobId(orig),
        };
      },
    });
    try {
      app.put(NOTE, now);
      await ui.refresh();
      await plugin.commentService.follower.idle();
      assert.ok(followEvents.length >= 1, "P0-3: onCaughtUp fires changed({ follow: true })");
      let disposedFollower = false;
      const origDispose = plugin.commentService.follower.dispose.bind(plugin.commentService.follower);
      plugin.commentService.follower.dispose = () => { disposedFollower = true; origDispose(); };
      plugin.commentService.dispose();
      assert.equal(disposedFollower, true, "P0-3: CommentService.dispose disposes AnchorFollower");
    } finally {
      unsub();
      unreg();
      ui.dispose();
    }

    const errApp = memoryApp();
    let failOnce = true;
    const origExists = errApp.vault.adapter.exists.bind(errApp.vault.adapter);
    errApp.vault.adapter.exists = async p => {
      if (failOnce) { failOnce = false; throw new Error("transient io error"); }
      return origExists(p);
    };
    const store = new CommentStore(errApp, {});
    await assert.rejects(() => store.load(), /transient io error/);
    await store.load();
    assert.equal(store.loaded, true, "P2-5: CommentStore.load retries cleanly after failure");
  });
});
