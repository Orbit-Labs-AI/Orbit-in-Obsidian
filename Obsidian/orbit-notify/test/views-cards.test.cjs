"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { copyCode, createMarkdownRenderer } = require("../../orbit-core/test/helpers/markdown-renderer.mjs");
const { viewsEnv, identityApi, inboxPlugin, openView } = require("./views-env.cjs");

test("a card offers an action only while the plugin that carries it out is there, and otherwise the document if there is one", async t => {
  const page = "Notes/Decision.md";
  const env = await viewsEnv(t, { files: { [page]: "Which one?" } });
  const plugin = inboxPlugin(env), view = openView(env, env.ReminderView, plugin);
  const offered = ({ category, decisions = null, sync = null, document = "" }) => {
    Object.assign(plugin, { decisionsApi: () => decisions, syncApi: () => sync });
    const api = identityApi({ records: { decision: [{ id: "dec-1", archived: false, values: { document } }] } });
    const bar = view.contentEl.createDiv(), menu = [];
    const row = { id: "r1", kind: category === "sync-conflict" ? "sync" : "decision", category, targetId: "dec-1", sourcePath: document };
    view.todoActions(bar, row, { actor: "bob", api, todo: {} }, { archived: false, vote: { phase: "voting" } }, bar.createEl("p"), menu);
    return { buttons: [...bar.querySelectorAll("button")].map(button => button.dataset.action), menu: menu.map(([, , , id]) => id) };
  };
  const openDecision = () => {}, openConflict = () => {};
  for (const [category, action] of Object.entries({ vote: "vote", "decision-edited": "vote", draft: "start", expired: "close", "decision-close": "close" })) {
    assert.deepEqual(offered({ category }), { buttons: [], menu: [] }, category);
    assert.deepEqual(offered({ category, document: page }), { buttons: ["open"], menu: [] }, category);
    assert.deepEqual(offered({ category, decisions: { openDecision } }).buttons, [action], category);
  }
  assert.deepEqual(offered({ category: "sync-conflict" }).buttons, []);
  assert.deepEqual(offered({ category: "sync-conflict", sync: {} }).buttons, []);
  assert.deepEqual(offered({ category: "sync-conflict", sync: { openConflict } }).buttons, ["resolve"]);
});

test("the copy button of a code block in an excerpt copies the code that is shown", async t => {
  const env = await viewsEnv(t, { obsidian: createMarkdownRenderer().obsidian });
  const view = openView(env, env.ReminderView, inboxPlugin(env)), slot = view.contentEl.createDiv(), code = "mysql team <dump.sql";
  const text = ["> [!tip] Load the dump", "> ```sh", "> " + code, "> ```"].join("\n");
  await env.clock.until(view.mount(slot, "excerpt-key", { text, sourcePath: "Notes/Sample.md" }, "row-1", null));
  assert.equal(slot.querySelector("code").textContent, code + "\n");
  assert.equal(await copyCode(slot), code);
});

test("the HTML of an excerpt reaches the renderer as text, and what the renderer returns loses its scripts, addresses and handlers", async t => {
  const rendered = [];
  const MarkdownRenderer = {
    async render(_app, markdown, target) {
      rendered.push(markdown.replaceAll("\u2060", ""));
      target.createEl("script", { text: "alert(1)" });
      target.createEl("a", { text: "bad", attr: { href: "javascript:alert(2)", onclick: "evil()" } });
    },
  };
  const env = await viewsEnv(t, { obsidian: { MarkdownRenderer } });
  const view = openView(env, env.ReminderView, inboxPlugin(env)), slot = view.contentEl.createDiv();
  const text = '<img src=x onerror="alert(1)">\n<obsidian://open?vault=v>\n```md\n<script>literal</script>\n```';
  await env.clock.until(view.mount(slot, "excerpt-key", { text, sourcePath: "Notes/Sample.md" }, "row-1", null));

  assert.equal(rendered.length, 1);
  assert.ok(rendered[0].includes('&lt;img src=x onerror="alert(1)">'));
  assert.ok(rendered[0].includes("&lt;obsidian://open?vault=v>"));
  assert.ok(rendered[0].includes("```md\n<script>literal</script>\n```"));
  const body = slot.querySelector(".orbit-ui-markdown"), link = body.querySelector("a");
  assert.ok(!body.querySelector("script"));
  assert.deepEqual([link.textContent, link.getAttribute("href"), link.getAttribute("onclick")], ["bad", null, null]);
});
