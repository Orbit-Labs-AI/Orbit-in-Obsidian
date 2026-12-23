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
