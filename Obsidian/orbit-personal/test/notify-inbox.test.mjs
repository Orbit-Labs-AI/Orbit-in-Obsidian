import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { renderEnv } from "../../orbit-core/test/helpers/render-dom.mjs";
import { requireWithObsidian } from "./helpers/obsidian.mjs";

const menu = [];
class Menu {
  constructor() { menu.length = 0; }
  addItem(build) {
    const item = { setTitle(title) { item.title = title; return item; }, setIcon: () => item, onClick(run) { item.run = run; return item; } };
    build(item); menu.push(item);
    return this;
  }
  showAtPosition() {}
}
const require = requireWithObsidian(import.meta.url, { Menu });
const OrbitNotifyPlugin = require("../plugins/orbit-notify/src/plugin.js");
const { NotifyView } = require("../plugins/orbit-notify/src/view.js");

const commentId = n => `${String(n).padStart(8, "0")}-0000-4000-8000-000000000000`;
const thread = (n, extra = {}, body = `Comment ${n}`) => ({ id: commentId(n), path: "Plan.md", state: "open", anchor: { startLine: n },
  comments: [{ id: commentId(n), depth: 0, authors: ["agent", "me"], body, createdAt: new Date(Date.UTC(2026, 11, 1, 10, 59 - n)).toISOString(), heads: [`h${n}`] }], ...extra });
const task = n => ({ id: String(n).repeat(64), kind: "task", targetId: `task-${n}`, title: `Task ${n}`, due: `2026-12-0${n}`, reason: "Overdue" });
const click = element => element.dispatchEvent({ type: "click", stopPropagation() {} });
const later = ms => new Promise(resolve => setTimeout(resolve, ms));
function deferred() { let resolve, reject; const promise = new Promise((done, fail) => { resolve = done; reject = fail; }); return { promise, resolve, reject }; }

async function openInbox({ tab = "comments", threads = [], rows = [] } = {}) {
  const env = renderEnv(), values = new Map([["ui:tab", tab]]), listeners = new Map(), sent = [];
  const workspace = { on(name, fn) { (listeners.get(name) || listeners.set(name, []).get(name)).push(fn); return {}; }, offref() {}, trigger(name, ...args) { for (const fn of listeners.get(name) || []) fn(...args); } };
  const store = { get: key => values.get(key), has: key => values.has(key), stamp: () => Date.now(), touch() {}, set(key, value) { this.setMany({ [key]: value }); },
    setMany(patch) { for (const [key, value] of Object.entries(patch)) if (value === null) values.delete(key); else values.set(key, value); } };
  const app = { workspace, vault: { getAbstractFileByPath: () => null }, plugins: { plugins: {} }, metadataCache: {} };
  const world = { threads, rows, reply: async () => {}, setState: async () => {}, complete: async () => {} };
  const plugin = Object.assign(Object.create(OrbitNotifyPlugin.prototype), {
    app, active: true, device: {}, providers: new Map(), lastError: "", delivery: { config: { enabled: false }, notices: () => [], receipts: {}, list: [] },
    ensureStore: async () => store, store: () => store, provider: () => null, snapshot: async () => ({ rows: world.rows }),
    changed() { workspace.trigger("orbit-notify:changed"); }, schedule() {},
    completeTask: item => world.complete(item),
    commentsApi: () => ({ version: 1, threads: async () => ({ threads: world.threads }), reply: input => { sent.push(input); return world.reply(input); }, setState: input => world.setState(input) }),
  });
  const view = new NotifyView({ app }, plugin);
  view.contentEl = env.element("div", { parent: env.doc.body });
  view.shown = true;
  view.contentEl.isShown = () => view.shown;
  await view.onOpen();
  const drawn = async () => { await later(80); await env.drain(); };
  await drawn();
  const card = n => view.contentEl.querySelectorAll(".orbit-notify-row").find(row => row.dataset.id === (typeof n === "string" ? n : commentId(n)));
  const act = (n, action) => click(card(n).querySelector(`[data-action="${action}"]`));
  const type = (n, text) => { const field = card(n).querySelector("textarea"); field.value = text; field.dispatchEvent({ type: "input" }); return field; };
  return { env, view, plugin, world, workspace, values, sent, drawn, card, act, type };
}

describe("A reply that you are writing in Notify", () => {
  it("stays, with the cursor in it, when the inbox is drawn again", async () => {
    const run = await openInbox({ threads: [thread(1), thread(2)] });
    run.act(2, "reply");
    const field = run.type(2, "half a sentence");
    assert.ok(run.env.doc.activeElement === field, "the reply has the focus");
    const moves = [];
    const container = run.card(2).parentNode, insert = container.insertBefore.bind(container), append = container.appendChild.bind(container);
    container.insertBefore = (node, at) => { moves.push(node.dataset?.id); return insert(node, at); };
    container.appendChild = node => { moves.push(node.dataset?.id); return append(node); };
    run.plugin.changed();
    await run.drawn();
    assert.deepEqual(moves, [], "a card that did not change stays in its place");
    run.world.threads = [thread(3, {}, "A new comment"), thread(1), thread(2, { anchor: { startLine: 40 }, state: "resolved" })];
    run.plugin.changed();
    await run.drawn();
    assert.equal(run.card(2).querySelector("textarea")?.value, "half a sentence");
    assert.ok(run.env.doc.activeElement === run.card(2).querySelector("textarea"), "the cursor is still in the reply");
  });

  it("is still there after a look at another tab", async () => {
    const run = await openInbox({ threads: [thread(1)] });
    run.act(1, "reply");
    run.type(1, "half a sentence");
    run.plugin.setTab("todo");
    await run.drawn();
    run.plugin.setTab("comments");
    await run.drawn();
    assert.equal(run.card(1).querySelector("textarea")?.value, "half a sentence");
  });

  it("is sent once and cannot be changed while it is sent, and answers the comment as it is now", async () => {
    const run = await openInbox({ threads: [thread(1)] }), sending = deferred();
    run.world.reply = () => sending.promise;
    run.act(1, "reply");
    const field = run.type(1, "Looks good");
    run.world.threads = [thread(1, {}, "Edited since")];
    run.world.threads[0].comments[0].heads = ["newer"];
    run.plugin.changed();
    await run.drawn();
    run.act(1, "send");
    await run.drawn();
    assert.equal(field.readOnly, true);
    field.dispatchEvent({ type: "input" });
    run.act(1, "send");
    await run.drawn();
    assert.equal(run.sent.length, 1);
    assert.deepEqual(run.sent[0].expectedHeads, ["newer"]);
    sending.resolve();
    await run.drawn();
    assert.equal(run.view.contentEl.querySelector("textarea"), null);
    assert.equal(run.plugin.commentRead(commentId(1)), true);
  });

  it("stays with the reason beside it when it could not be sent, also when the card was drawn again meanwhile", async () => {
    const run = await openInbox({ threads: [thread(1)] }), sending = deferred();
    run.world.reply = () => sending.promise;
    run.act(1, "reply");
    run.type(1, "Looks good");
    run.act(1, "send");
    await run.drawn();
    run.world.threads = [thread(1, { anchor: { startLine: 7 } })];
    run.plugin.changed();
    await run.drawn();
    sending.reject(new Error("The thread changed."));
    await run.drawn();
    assert.equal(run.card(1).querySelector(".on-err").textContent, "The thread changed.");
    assert.equal(run.card(1).querySelector("textarea").value, "Looks good");
    assert.equal(run.card(1).querySelector("textarea").readOnly, false);
  });
});

describe("The inbox", () => {
  it("says at the top why an action failed when its card has left the list", async () => {
    const run = await openInbox({ tab: "todo", rows: [task(1), task(2)] }), completing = deferred();
    run.world.complete = () => completing.promise;
    click(run.card(task(1).id).querySelectorAll("button").find(button => button.textContent.includes("完成")));
    run.world.rows = [task(2)];
    run.plugin.changed();
    await run.drawn();
    completing.reject(new Error("The task is gone."));
    await run.drawn();
    assert.match(run.view.contentEl.querySelector(".on-att").textContent, /The task is gone\./);
  });

  it("keeps the keyboard in the list when the card in use leaves it", async () => {
    const run = await openInbox({ tab: "todo", rows: [task(1), task(2)] });
    run.card(task(1).id).focus();
    run.world.rows = [task(2)];
    run.plugin.changed();
    await run.drawn();
    assert.ok(run.env.doc.activeElement === run.card(task(2).id), "the next card has the focus");
    run.world.rows = [];
    run.plugin.changed();
    await run.drawn();
    assert.ok(run.env.doc.activeElement === run.view.shell.list, "the list has the focus");
  });

  it("is drawn while changes keep arriving, and when it is shown again", async () => {
    const run = await openInbox({ tab: "todo", rows: [task(1)] });
    run.world.rows = [task(1), task(2)];
    for (let turn = 0; turn < 10; turn++) { run.plugin.changed(); await later(30); }
    assert.ok(run.card(task(2).id), "the new to-do is on the screen");
    run.view.shown = false;
    run.world.rows = [task(3)];
    run.plugin.changed();
    await run.drawn();
    run.view.shown = true;
    run.workspace.trigger("layout-change");
    await run.drawn();
    assert.ok(run.card(task(3).id), "the list is current as soon as it is shown");
  });

  it("says in the person's language why a reply, a thread or a task was refused", async () => {
    const run = await openInbox({ threads: [thread(1)] });
    const refused = async (message, code) => {
      run.world.setState = async () => { throw Object.assign(new Error(message), { code }); };
      run.act(1, "resolve");
      await run.drawn();
      return run.card(1).querySelector(".on-err").textContent;
    };
    assert.match(await refused("This comment changed. Read the thread again and give its current expectedHeads.", "CONFLICT"), /^刚刚有了新的改动/);
    assert.match(await refused("No thread has this ID.", "NOT_FOUND"), /^这条内容已经不在了/);
    assert.match(await refused("Reopen the resolved thread before replying.", "CONFLICT"), /^请先重新打开/);
    assert.equal(await refused("页面的审阅状态已变化。", "CONFLICT"), "页面的审阅状态已变化。");
  });

  it("opens a to-do from its card's menu", async () => {
    const run = await openInbox({ tab: "todo", rows: [task(1)] }), opened = [];
    run.plugin.openTask = async item => { opened.push(item); };
    click(run.card(task(1).id).querySelector(".on-more"));
    menu.find(item => item.title.includes("打开")).run();
    await run.drawn();
    assert.deepEqual(opened, ["task-1"]);
    assert.equal(run.plugin.todoRead(task(1).id), true);
  });

  it("shows why Remind tomorrow in a card's menu failed", async () => {
    const run = await openInbox({ tab: "todo", rows: [task(1)] });
    run.plugin.snooze = async () => { throw new Error("The mark could not be saved."); };
    click(run.card(task(1).id).querySelector(".on-more"));
    menu.find(item => item.title.includes("明天")).run();
    await run.drawn();
    assert.equal(run.card(task(1).id).querySelector(".on-err").textContent, "The mark could not be saved.");
  });
});
