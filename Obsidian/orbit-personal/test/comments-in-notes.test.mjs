import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { personalHost } from "./helpers/personal-host.mjs";

const AGENT = Object.freeze({ harness: "Claude Code", model: "Opus 5.5" });
const NOTE = "Notes/Plan.md";
const TEXT = "# Plan\n\nFirst paragraph about the budget.\n\nSecond paragraph about the timeline.\n";

async function scene(t, { files = {}, path = NOTE, ...options } = {}) {
  const host = personalHost(t, { files: { [NOTE]: TEXT, ...files }, ...options }), { clock, app } = host;
  const plugin = await host.boot(), service = plugin.commentService, ui = plugin.commentInterface, comments = plugin.commentsView;
  const wait = promise => clock.until(promise), view = await host.open(path);
  await wait(view.setMode(view.previewMode));
  await clock.advance(400);
  host.dom.place(comments.scrollerOf(view), { left: 0, top: 0, width: 1400, height: 700 });
  return {
    host, app, clock, plugin, service, ui, comments, view, wait, file: app.vault.getFileByPath(path),
    post: async (quote, text = "Final?") => { const thread = await wait(service.request("comment.post", { path, selector: { quote }, text, agent: AGENT })); await clock.advance(500); return thread; },
    state: async (id, change) => { await wait(service.request("comment.state", { id, ...change, agent: AGENT, expectedHeads: service.store.get(id).heads })); await clock.advance(500); },
    margin: () => [...comments.rails].find(rail => rail.alive),
    sidebar: async () => { const side = await wait(comments.showSidebar({ path })); await clock.advance(500); return side; },
  };
}
const texts = service => service.store.list().map(record => record.values.text).sort();

describe("comments of Orbit in Obsidian Personal beside an open note", () => {
  it("the margin and its count drop a comment that an agent resolves, and show it again when it is reopened", async t => {
    const { post, state, margin } = await scene(t), { id } = await post("First paragraph");
    assert.deepEqual([margin().openCount, margin().cards.has(id)], [1, true]);
    await state(id, { resolved: true });
    assert.deepEqual([margin().openCount, margin().cards.has(id)], [0, false]);
    await state(id, { resolved: false });
    assert.deepEqual([margin().openCount, margin().cards.has(id)], [1, true]);
  });

  it("the sidebar shows the line where a passage stands now", async t => {
    const { app, clock, wait, file, post, sidebar } = await scene(t);
    await post("First paragraph");
    const side = await sidebar();
    assert.match(side.list.textContent, /Line 3/);
    await wait(app.vault.modify(file, TEXT.replace("First", "Something new.\n\nFirst")));
    await clock.advance(1000);
    assert.match(side.list.textContent, /Line 5/);
  });

  it("the sidebar's filter Mine keeps only what the person wrote, and no card names the person's placeholder", async t => {
    const { ui, wait, clock, post, sidebar } = await scene(t), { id } = await post("First paragraph");
    const { digest } = await import("../../orbit-core/markdown/markdown.js").then(module => module.default);
    const anchor = await wait(ui.capture({ path: NOTE, expectedHash: digest(TEXT), from: 0, to: 0 }));
    const own = await wait(ui.add({ topicKind: "document", anchor, text: "My own", expectedTopicHeads: [] }));
    await clock.advance(500);
    const side = await sidebar();
    assert.deepEqual([...side.cards.keys()].sort(), [id, own.id].sort());
    assert.equal(side.contentEl.textContent.includes("@me"), false);
    side.flagButtons.get("mine").click();
    assert.deepEqual(side.shown.map(thread => thread.id), [own.id]);
  });

  it("the sidebar says that Orbit's own files take no comments, not that comments are still loading", async t => {
    const { clock, sidebar } = await scene(t), side = await sidebar();
    side.setPath("Orbit/README.md");
    await clock.advance(300);
    assert.equal(side.status.textContent, "Comments are not available for this note.");
  });

  it("a comment and a reply that are being written while the note is renamed are sent to the note under its new name", async t => {
    const { host, app, clock, wait, service, comments, file, sidebar } = await scene(t);
    await wait(comments.captureActive(false));
    await clock.advance(300);
    const comment = host.editors.at(-1);
    comment.type("On the whole note");
    await wait(app.vault.rename(file, "Notes/Renamed.md"));
    await clock.advance(200);
    comment.submit();
    await clock.advance(1500);
    const [root] = service.roots();
    assert.deepEqual([root?.values.text, root?.values.anchor.path], ["On the whole note", "Notes/Renamed.md"]);
    const side = await sidebar();
    side.setPath("Notes/Renamed.md");
    await clock.advance(300);
    side.cards.get(root.id).discussion.compose();
    await clock.advance(100);
    const reply = host.editors.at(-1);
    reply.type("And an answer");
    await wait(app.vault.rename(file, "Notes/Again.md"));
    await clock.advance(1000);
    reply.submit();
    await clock.advance(1000);
    assert.deepEqual(texts(service), ["And an answer", "On the whole note"]);
    assert.equal(service.pathOf(service.roots()[0]), "Notes/Again.md");
  });

  it("the margin offers Undo for a deleted comment for eight seconds and takes the card away by itself", async t => {
    const { ui, clock, wait, service, post, margin } = await scene(t);
    const [kept, gone] = [await post("First paragraph"), await post("Second paragraph")];
    for (const { id } of [kept, gone]) await wait(ui.remove(id, { expectedHeads: service.store.get(id).heads }));
    await clock.advance(300);
    const undo = id => margin().cards.get(id)?.el.querySelector(".orbit-discussion-undo");
    undo(kept.id).click();
    await clock.advance(500);
    assert.equal(service.store.get(kept.id).values.deleted, false);
    assert.ok(undo(gone.id), "the offer stands before the eight seconds are over");
    await clock.advance(9000);
    assert.deepEqual([...margin().cards.keys()], [kept.id]);
  });

  it("a deleted comment without a reply leaves the sidebar, the list for agents and the Board once Undo has ended, and one with a reply stays", async t => {
    const { ui, clock, wait, service, post, sidebar } = await scene(t), [gone, kept] = [await post("First paragraph"), await post("Second paragraph")];
    await wait(service.request("comment.reply", { threadId: kept.id, parentId: kept.id, text: "An answer", agent: AGENT, expectedHeads: service.store.get(kept.id).heads }));
    const side = await sidebar(), shown = () => side.shown.map(thread => thread.id);
    for (const { id } of [gone, kept]) await wait(ui.remove(id, { expectedHeads: service.store.get(id).heads }));
    await clock.advance(1000);
    assert.deepEqual(shown(), [gone.id, kept.id]);
    side.cards.get(gone.id).el.querySelector(".orbit-discussion-undo").click();
    await clock.advance(500);
    assert.equal(service.store.get(gone.id).values.deleted, false);
    await wait(ui.remove(gone.id, { expectedHeads: service.store.get(gone.id).heads }));
    await clock.advance(9000);
    assert.deepEqual([shown(), side.countEl.textContent], [[kept.id], "1"]);
    assert.deepEqual((await wait(service.request("comment.threads", {}))).threads.map(thread => thread.id), [kept.id]);
    assert.equal((await wait(service.request("comment.thread", { id: gone.id }))).thread.deleted, true);
  });

  it("a comment moves to the passage that another device chose for it although a note is saved in the same moment", async t => {
    const { app, ui, clock, wait, service, post, host } = await scene(t, { files: { "Other.md": "# Other\n\nAnother sentence to comment on.\n" } });
    const { id } = await post("First paragraph"), other = app.vault.getFileByPath("Other.md"), { captureAnchor } = host.source("orbit-core/collab/comment-anchor.js");
    await wait(service.request("comment.post", { path: "Other.md", selector: { quote: "Another sentence" }, text: "?", agent: AGENT }));
    await clock.advance(500);
    const from = TEXT.indexOf("Second"), anchor = captureAnchor(NOTE, TEXT, { from, to: from + 16 });
    const stop = service.subscribe(() => { stop(); app.vault.trigger("modify", other); });
    await wait(service.store.append(id, { anchor, authors: ["me"] }, { parents: service.store.get(id).heads }));
    await clock.advance(1000);
    assert.equal(ui.location(id).from, from);
  });

  it("follows a passage that is rewritten step by step in the same sitting in which the comment was written", async t => {
    const { app, ui, clock, wait, service, file, post } = await scene(t), rows = [], { id } = await post("First paragraph about the budget.");
    app.internalPlugins.getEnabledPluginById = name => (name === "file-recovery" ? { db: { transaction: () => ({ store: { index: () => ({ getAll: async path => rows.filter(row => row.path === path) }) } }) } } : null);
    const keep = data => { rows.push({ path: NOTE, ts: clock.now(), data }); };
    keep(TEXT);
    const steps = ["First paragraph about all the costs.", "First words about all the costs of it.", "Opening words, with all the costs of it in them."];
    for (const step of steps) {
      await clock.advance(5 * 60000);
      const text = TEXT.replace("First paragraph about the budget.", step);
      await wait(app.vault.modify(file, text));
      keep(text);
      await clock.advance(1000);
      await wait(service.follower.idle());
      await clock.advance(1000);
      const place = ui.location(id);
      assert.deepEqual([place.status, place.follow?.state, text.slice(place.from, place.to)], ["attached", "followed", step]);
    }
  });

  it("finds a rewritten passage again when File recovery opens its snapshots only after the comments were read", async t => {
    const { app, ui, clock, wait, service, file, post } = await scene(t), { id } = await post("First paragraph about the budget.");
    const rewritten = TEXT.replace("First paragraph about the budget.", "Opening words, with other numbers in them.");
    const snapshots = [TEXT, TEXT.replace("First paragraph about", "First words, with"), rewritten.replace("Opening", "First")];
    const recovery = { db: null }, rows = snapshots.map((data, i) => ({ path: NOTE, ts: Date.parse("2026-12-03T10:00:00Z") + i * 3600000, data }));
    app.internalPlugins.getEnabledPluginById = name => (name === "file-recovery" ? recovery : null);
    await wait(app.vault.modify(file, rewritten));
    await clock.advance(1000);
    assert.equal(ui.location(id).status, "detached");
    recovery.db = { transaction: () => ({ store: { index: () => ({ getAll: async path => rows.filter(row => row.path === path) }) } }) };
    await clock.advance(32000);
    await wait(service.follower.idle());
    await clock.advance(1000);
    const place = ui.location(id);
    assert.deepEqual([place.status, rewritten.slice(place.from, place.to)], ["attached", "Opening words, with other numbers in them."]);
  });
});
