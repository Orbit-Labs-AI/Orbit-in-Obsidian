import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { requireWithObsidian } from "./helpers/obsidian.mjs";

const require = requireWithObsidian(import.meta.url);
const { Lists, commentRows } = require("../plugins/orbit-notify/src/todos.js");
const { TABS, commentSection } = require("../plugins/orbit-notify/src/notify-sections.js");
const OrbitNotifyPlugin = require("../plugins/orbit-notify/src/plugin.js");

const AGENT = { harness: "Claude Code", model: "Opus 5.5" };
const id = n => `${String(n).padStart(8, "0")}-0000-4000-8000-000000000000`;
const comment = (n, { depth = 0, authors = ["agent", "me"], at = n, deleted = false, quote = "" } = {}) => ({ id: id(n), parentId: depth ? id(1) : null, depth, authors, agent: authors.includes("agent") ? AGENT : null,
  createdAt: new Date(Date.UTC(2026, 11, 3, 10, at)).toISOString(), body: deleted ? "" : `Text ${n}`, deleted, heads: [id(100 + n)], origin: { quote, startLine: 9, headings: ["Risks"] } });
const thread = (comments, extra = {}) => ({ id: comments[0].id, path: "Notes/Plan.md", state: "open", document: { state: "live" }, anchor: { quote: "the selected text", original: "", startLine: 3, headings: ["Plan"] }, comments, ...extra });

describe("Notify's rows of comments by agents", () => {
  it("lists every comment and reply an agent wrote, newest first, with the selected text, the place and the read state, and none of the person's", () => {
    const threads = [
      thread([comment(1), comment(2, { depth: 1, authors: ["me"] }), comment(3, { depth: 1, quote: "the reply's passage" }), comment(4, { depth: 1, deleted: true })]),
      thread([comment(5, { at: 0 })], { path: "Other.md", state: "resolved", document: { state: "deleted" } }),
    ];
    const rows = commentRows(threads, key => key === id(3));
    assert.deepEqual(rows.map(row => row.id), [id(3), id(1), id(5)]);
    assert.deepEqual(rows.map(row => [row.first, row.quote, row.startLine, row.headings.join("/"), row.read]), [
      [false, "the reply's passage", 9, "Risks", true],
      [true, "the selected text", 3, "Plan", false],
      [true, "the selected text", 3, "Plan", false],
    ]);
    assert.equal(rows[2].gone, true);
    assert.equal(rows[2].state, "resolved");
    assert.deepEqual(rows[0].threadHeads, [id(101)]);
    assert.deepEqual(rows[0].agent, AGENT);
  });

  it("keeps read marks per comment in the account's state, under their own keys", () => {
    const values = new Map();
    const store = { get: key => values.get(key), setMany(patch) { for (const [key, value] of Object.entries(patch)) { if (value === null) values.delete(key); else values.set(key, value); } } };
    const lists = Object.assign(Object.create(Lists.prototype), { store: () => store, changed() { lists.changes = (lists.changes || 0) + 1; } });
    lists.markComments([id(1), "not-an-id"], true);
    assert.deepEqual([...values.keys()], [`c:${id(1)}`]);
    assert.equal(lists.commentRead(id(1)), true);
    lists.markComments([id(1)], false);
    assert.equal(values.size, 0);
    assert.deepEqual(TABS.comments, { sections: ["unread"], last: "read" });
    assert.equal(commentSection({ read: true }), "read");
  });

  it("marks a comment read only after reveal resolves (BUG-290)", async () => {
    const values = new Map();
    const store = { get: key => values.get(key), setMany(patch) { for (const [key, value] of Object.entries(patch)) { if (value === null) values.delete(key); else values.set(key, value); } } };
    let shouldFail = true;
    const plugin = Object.assign(Object.create(OrbitNotifyPlugin.prototype), {
      store: () => store,
      changed() {},
      commentsApi: () => ({
        async reveal() {
          if (shouldFail) throw new Error("Missing passage");
          return true;
        },
      }),
    });
    const row = { id: id(7), threadId: id(1) };
    await assert.rejects(() => plugin.openComment(row), /Missing passage/);
    assert.equal(plugin.commentRead(row.id), false);
    shouldFail = false;
    await plugin.openComment(row);
    assert.equal(plugin.commentRead(row.id), true);
  });

  it("renders accessible comment rows with semantic classes, action hooks, and Send disabled until text is typed", async () => {
    const { renderEnv } = await import("../../orbit-core/test/helpers/render-dom.mjs");
    const { NotifyView } = require("../plugins/orbit-notify/src/view.js");
    const env = renderEnv();
    const view = Object.assign(Object.create(NotifyView.prototype), {
      app: { vault: { getAbstractFileByPath: () => null } },
      contentEl: env.doc.createElement("div"),
      plugin: {
        markComments() {},
        needComments: () => ({ reply: async () => {}, setState: async () => {} }),
        openComment: async () => {},
        changed() {},
      },
      run: () => {},
    });
    const row = commentRows([thread([comment(1)])], () => false)[0];
    const card = view.renderCard(row, "comments");
    assert.ok(card.className.includes("orbit-notify-row"));
    assert.equal(card.dataset.kind, "comment");
    assert.ok(card.attributeMap.get("aria-label"), "listitem carries accessible aria-label");
    assert.ok(card.querySelector(".orbit-notify-comment-text")?.textContent.includes("Text 1"));
    assert.ok(card.querySelector(".orbit-notify-comment-quote")?.textContent.includes("selected text"));
    assert.ok(card.querySelector(".orbit-notify-comment-place")?.textContent.includes("Plan"));
    const replyBtn = card.querySelector('[data-action="reply"]');
    const resolveBtn = card.querySelector('[data-action="resolve"]');
    assert.ok(replyBtn && resolveBtn);
    replyBtn.dispatchEvent({ type: "click", stopPropagation() {} });
    const replyBox = card.querySelector(".orbit-notify-reply");
    const sendBtn = card.querySelector('.orbit-notify-reply [data-action="send"]');
    const ta = card.querySelector(".orbit-notify-reply textarea");
    assert.ok(replyBox && sendBtn && ta);
    assert.equal(sendBtn.disabled, true);
    ta.value = "Looks good";
    ta.dispatchEvent({ type: "input" });
    assert.equal(sendBtn.disabled, false);
  });
});
