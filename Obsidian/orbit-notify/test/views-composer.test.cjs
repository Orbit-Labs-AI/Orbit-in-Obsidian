"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { viewsEnv, identityApi, inboxPlugin, openView, hex, FIXTURE_NOW_MS } = require("./views-env.cjs");

const CARD = ".orbit-notify-row.is-comment", FIELD = ".orbit-notify-composer textarea";
const comment = (id, author, body, ago) => ({ id, author, authors: [author], agent: null, body, createdAt: new Date(FIXTURE_NOW_MS - ago).toISOString(), deleted: false, heads: [`h-${id}`] });
const commentRow = (n, commentId, sender, ago) => ({
  id: hex(n), group: "thread:document:root-1", kind: "comment", reason: "comment", sender, senders: [sender], path: "Notes/Plan.md", line: 12,
  commentId, topicKind: "document", topicId: "root-1", at: FIXTURE_NOW_MS - ago, count: 1, read: false,
});

const same = (actual, expected, message) => assert.ok(actual === expected, message);

async function inbox(env, { add } = {}) {
  const api = identityApi();
  api.comments = { revision: () => ({ expectedTopicHeads: ["h-root-1"], expectedSourceHash: "hash-1" }) };
  const plugin = inboxPlugin(env, { api, inbox: [commentRow(8, "comment-2", "alice", 60000)] });
  const thread = {
    id: "root-1", path: "Notes/Plan.md", state: "open", deleted: false, heads: ["h-root-1"], anchor: { quote: "the plan", original: "", headings: ["Plan"], startLine: 12 },
    comments: [comment("root-1", "bob", "Is this right?", 120000), comment("comment-2", "alice", "Please check the numbers.", 60000)],
  };
  const posted = [], state = { revision: 1 };
  env.host.app.plugins.plugins["orbit-comments"] = { api: {
    version: 1, thread: async () => structuredClone(thread), threadsRevision: () => String(state.revision),
    add: add ? request => add(request, posted, env) : async request => { posted.push(request); return { ok: true }; },
  } };
  const view = openView(env, env.ReminderView, plugin);
  await view.onOpen();
  await env.clock.advance(2000);
  const setInbox = rows => {
    const all = plugin.delivery.state;
    plugin.delivery.state = { ...all, actors: { ...all.actors, bob: { ...all.actors.bob, inbox: rows } } };
  };
  const redraw = async () => { state.revision++; env.host.app.workspace.trigger("orbit-comments:changed"); plugin.changed(); await env.clock.advance(2000); };
  const newer = async () => {
    thread.comments.push(comment("comment-3", "carol", "I will look too.", 0));
    setInbox([commentRow(9, "comment-3", "carol", 0), commentRow(8, "comment-2", "alice", 60000)]);
    await redraw();
  };
  const card = () => view.contentEl.querySelector(CARD), field = () => view.contentEl.querySelector(FIELD);
  const reply = text => {
    card().querySelector('[data-action="reply"]').click();
    const input = field();
    input.focus();
    input.value = text;
    env.fire(input, "input");
    return input;
  };
  const key = (init, target = field()) => env.fire(target, "keydown", init);
  return { api, plugin, view, thread, posted, setInbox, redraw, newer, card, field, reply, key, doc: view.contentEl.ownerDocument };
}

async function scene(t, options, run) {
  const env = await viewsEnv(t);
  const ctx = await inbox(env, options);
  await run(ctx, env);
  await ctx.view.onClose();
}

test("a reply under way stays in its card with its text when a newer comment leads the card, says whom it answers and is sent to that comment", t => scene(t, {}, async ({ card, field, reply, newer, posted }, env) => {
  const input = reply("Line 4 is off by one");
  assert.equal(card().querySelector(".orbit-notify-composer-for")?.hidden, true, "while the answered comment leads, the card itself says whom the reply answers");
  await newer();
  assert.equal(card().dataset.comment, "comment-3", "the newer comment leads the card");
  same(field(), input, "the reply field is the same element");
  assert.equal(input.value, "Line 4 is off by one");
  const target = card().querySelector(".orbit-notify-composer-for");
  assert.equal(target.hidden, false);
  assert.match(target.textContent, /Alice/);
  assert.match(target.textContent, /Please check the numbers/);
  card().querySelector('[data-action="send"]').click();
  await env.clock.advance(1000);
  assert.deepEqual(posted.map(item => [item.parentId, item.text, item.expectedParentHeads]), [["comment-2", "Line 4 is off by one", ["h-comment-2"]]]);
  same(field(), null, "a sent reply leaves the card");
}));

test("a reply under way is back in its card with its text when the inbox opens again, also when a newer comment leads the card by then", t => scene(t, {}, async ({ view, plugin, reply, newer }, env) => {
  reply("Half a sentence");
  await view.onClose();
  await newer();
  const again = openView(env, env.ReminderView, plugin);
  try {
    await again.onOpen();
    await env.clock.advance(2000);
    assert.equal(again.contentEl.querySelector(CARD).dataset.comment, "comment-3");
    assert.equal(again.contentEl.querySelector(CARD + " textarea")?.value, "Half a sentence");
    assert.match(again.contentEl.querySelector(".orbit-notify-composer-for").textContent, /Alice/);
  } finally { await again.onClose(); }
}));

test("Send and Cancel stay focusable but cannot interrupt a pending reply, and a failed send keeps keyboard focus", async t => {
  let reject;
  await scene(t, { add: (request, posted) => new Promise((_, no) => { posted.push(request); reject = no; }) }, async ({ card, reply, doc, posted }, env) => {
    const input = reply("Checked");
    const send = card().querySelector('[data-action="send"]'), cancel = card().querySelector('[data-action="cancel"]');
    send.focus();
    send.click();
    await env.clock.advance(200);
    for (const button of [send, cancel]) {
      assert.ok(!button.disabled, "a browser drops focus when a button is disabled");
      assert.equal(button.getAttribute("aria-disabled"), "true");
    }
    cancel.click();
    send.click();
    assert.ok(input.isConnected && input.readOnly);
    reject(new Error("Document thread changed. Review it before replying."));
    await env.clock.advance(500);
    assert.equal(posted.length, 1);
    same(doc.activeElement, send, "focus stays on Send for retry");
    assert.ok(send.isConnected && !input.readOnly);
    for (const button of [send, cancel]) assert.notEqual(button.getAttribute("aria-disabled"), "true");
  });
});

test("a reply that is open in two inboxes has one text, is sent once and tells both why it failed", async t => {
  let refuse;
  await scene(t, { add: (request, posted) => { posted.push(request); return new Promise((_, no) => { refuse = no; }); } }, async ({ view, plugin, reply, key, field, posted }, env) => {
    const second = openView(env, env.ReminderView, plugin), there = selector => second.contentEl.querySelector(selector);
    try {
      await second.onOpen();
      await env.clock.advance(1000);
      reply("From the first");
      there(CARD + ' [data-action="reply"]').click();
      assert.equal(there(FIELD).value, "From the first");
      there(FIELD).value = "From the second";
      env.fire(there(FIELD), "input");
      assert.equal(field().value, "From the second");
      key({ key: "Enter", ctrlKey: true });
      key({ key: "Enter", ctrlKey: true }, there(FIELD));
      there('.orbit-notify-composer [data-action="send"]').click();
      await env.clock.advance(500);
      assert.deepEqual(posted.map(item => item.text), ["From the second"]);
      refuse(new Error("Document thread changed. Review it before replying."));
      await env.clock.advance(500);
      for (const inbox of [view, second]) {
        assert.notEqual(inbox.contentEl.querySelector(".orbit-notify-composer [role=alert]").textContent, "");
        assert.equal(inbox.contentEl.querySelector(FIELD).readOnly, false);
      }
      there('.orbit-notify-composer [data-action="cancel"]').click();
      assert.deepEqual([view, second].map(inbox => inbox.contentEl.querySelectorAll(FIELD).length), [0, 0]);
    } finally { await second.onClose(); }
  });
});

test("a language switch and a reload of Identity keep a reply under way: the text and the focus stay, and the buttons follow the language", t => scene(t, {}, async ({ api, plugin, view, card, field, reply, doc }, env) => {
  const labels = () => [...card().querySelectorAll(".orbit-notify-composer button")].map(button => button.textContent);
  let language = "zh-CN";
  env.i18n.configureI18n(() => language);
  env.host.app.workspace.trigger("orbit-language:changed");
  await env.clock.advance(1000);
  const input = reply("Half a sentence");
  input.selectionStart = 2;
  input.selectionEnd = 6;
  env.fire(input, "compositionstart");
  assert.deepEqual(labels(), ["发送", "取消"]);
  language = "en";
  env.host.app.workspace.trigger("orbit-language:changed");
  await env.clock.advance(1000);
  assert.equal(field()?.value, "Half a sentence");
  assert.deepEqual(labels(), ["Send", "Cancel"]);
  same(field(), input, "the same editor stays connected during composition");
  same(doc.activeElement, input, "the language switch keeps the focus");
  assert.deepEqual([input.selectionStart, input.selectionEnd], [2, 6]);
  env.fire(input, "compositionend");
  const reloaded = { ...api };
  env.host.app.plugins.plugins["orbit-identity"] = { api: reloaded };
  plugin.snapshot = async () => ({ actor: reloaded.getActor(), api: reloaded, rows: [], signature: "reloaded" });
  env.host.app.workspace.trigger("orbit-identity:loaded");
  await env.clock.advance(1000);
  assert.ok(view.shownApi === reloaded, "the inbox shows the reloaded Identity");
  assert.equal(field()?.value, "Half a sentence");
  same(doc.activeElement, field(), "the focus is back in the reply field");
}));

test("Reply on a card whose newer comment leads turns the reply under way to that comment and keeps its text", t => scene(t, {}, async ({ card, field, reply, newer, posted }, env) => {
  const input = reply("Thanks, both");
  await newer();
  card().querySelector('[data-action="reply"]').click();
  same(field(), input, "the reply field is the same element");
  assert.equal(input.value, "Thanks, both");
  assert.equal(card().querySelector(".orbit-notify-composer-for").hidden, true);
  card().querySelector('[data-action="send"]').click();
  await env.clock.advance(1000);
  assert.deepEqual(posted.map(item => [item.parentId, item.text]), [["comment-3", "Thanks, both"]]);
}));

test("a card that is drawn again leaves the reply field in the document, with the focus in it", t => scene(t, {}, async ({ card, field, reply, redraw, thread, doc }) => {
  const input = reply("Checked line 4");
  let left = 0;
  const removed = input.parentNode.remove;
  input.parentNode.remove = function () { left++; return removed.call(this); };
  thread.state = "resolved";
  await redraw();
  assert.match(card().textContent, /已解决|Resolved/, "the card was drawn again");
  same(field(), input, "the reply field is the same element");
  same(doc.activeElement, input, "the focus stays in the reply field");
  assert.equal(left, 0);
}));

test("a card with a reply under way stays in its section when it is read elsewhere, and moves to Read once the reply is given up", t => scene(t, {}, async ({ card, field, reply, plugin, view }, env) => {
  reply("Half a sentence");
  plugin.markActivity([hex(8)], true, "bob");
  await env.clock.advance(1000);
  assert.equal(card()?.closest("[data-pane]").dataset.pane, "discussions");
  assert.equal(field()?.value, "Half a sentence");
  card().querySelector('[data-action="cancel"]').click();
  await env.clock.advance(1500);
  same(view.contentEl.querySelector('[data-pane="discussions"] ' + CARD), null, "the card has left Discussions");
}));

test("a reply that is started on a read card stays with it in Read", t => scene(t, {}, async ({ card, field, reply, plugin, redraw, thread }, env) => {
  plugin.setPaneOpen("activity", "read", true);
  plugin.markActivity([hex(8)], true, "bob");
  await env.clock.advance(1500);
  assert.equal(card().closest("[data-pane]").dataset.pane, "read");
  const input = reply("One more thing");
  thread.state = "resolved";
  await redraw();
  assert.equal(card().closest("[data-pane]").dataset.pane, "read");
  same(field(), input, "the reply field is the same element");
}));

test("why another action of the card failed goes under the card, not into the reply under way", t => scene(t, {}, async ({ card, reply, plugin, redraw, thread }, env) => {
  reply("Half a sentence");
  plugin.markActivity = () => new Promise((resolve, refuse) => env.clock.setTimeout(() => refuse(new Error("This page is no longer available.")), 1500));
  card().querySelector('[data-action="archive"]').click();
  thread.state = "resolved";
  await redraw();
  assert.equal(card().querySelector(".orbit-notify-composer [role=alert]").textContent, "");
  assert.notEqual(card().querySelector(":scope > .orbit-notify-main > [role=alert]").textContent, "");
}));

test("the send key posts a reply once, however often it is pressed or repeats while the post runs, and the Send button shares the guard", t => scene(t, {
  add: (request, posted, env) => new Promise(resolve => env.clock.setTimeout(() => { posted.push(request); resolve({ ok: true }); }, 300)),
}, async ({ card, field, reply, key, posted }, env) => {
  const input = reply("Checked, they add up.");
  key({ key: "Enter", metaKey: true });
  await env.clock.advance(30);
  key({ key: "Enter", metaKey: true, repeat: true });
  key({ key: "Enter", ctrlKey: true });
  card().querySelector('[data-action="send"]').click();
  assert.equal(input.readOnly, true, "nothing can be typed into a reply that is being sent");
  await env.clock.advance(2000);
  assert.equal(posted.length, 1);
  same(field(), null, "the reply field has left");
}));

test("a change of account while the thread opens keeps the reply in the composer without sending it", t => scene(t, {}, async ({ card, field, reply, posted, thread }, env) => {
  const plugins = env.host.app.plugins.plugins, original = plugins["orbit-identity"];
  let finish;
  plugins["orbit-comments"].api.thread = () => new Promise(resolve => { finish = resolve; });
  reply("Bob's private draft");
  card().querySelector('[data-action="send"]').click();
  await env.clock.settle();
  plugins["orbit-identity"] = { api: identityApi({ actor: "alice" }) };
  finish(thread);
  await env.clock.settle();
  plugins["orbit-identity"] = original;
  assert.equal(posted.length, 0);
  assert.equal(field()?.value, "Bob's private draft");
  assert.match(card().querySelector(".orbit-notify-composer [role=alert]").textContent, /身份|Identity/);
}));

test("a replacement of Identity, even for the same account, cancels a pending change of thread state", t => scene(t, {}, async ({ plugin, thread }, env) => {
  const plugins = env.host.app.plugins.plugins, actions = [];
  const api = plugins["orbit-comments"].api;
  api.resolve = async () => { actions.push("resolve"); };
  api.thread = async () => { plugins["orbit-identity"] = { api: identityApi() }; return thread; };
  await assert.rejects(plugin.resolveCommentThread({ topicId: thread.id }, true), /Identity/);
  assert.equal(actions.length, 0);
}));

test("a comment action that finishes under a different account never marks its inbox read", t => scene(t, {}, async ({ plugin, thread }, env) => {
  const plugins = env.host.app.plugins.plugins, original = plugins["orbit-identity"], marks = [];
  const change = async () => { plugins["orbit-identity"] = { api: identityApi({ actor: "alice" }) }; };
  Object.assign(plugins["orbit-comments"].api, { add: change, resolve: change, openThread: change });
  plugin.markActivity = () => marks.push(plugin.actorNow());
  const row = { topicId: thread.id, commentId: "comment-2", rows: [{ id: hex(8) }] };
  await plugin.replyToComment(row, "Sent");
  plugins["orbit-identity"] = original;
  await plugin.resolveCommentThread(row, true);
  plugins["orbit-identity"] = original;
  await plugin.openCommentThread("bob", row, original.api);
  assert.deepEqual(marks, []);
}));

test("a late post cannot discard a replacement reply or an edit back to the same words, even on reopening", async t => {
  for (const replace of [true, false]) {
    let answer;
    await scene(t, { add: () => new Promise(resolve => { answer = resolve; }) }, async ({ view, card, field, reply, plugin, key }, env) => {
      reply("Please check");
      key({ key: "Enter", ctrlKey: true });
      await env.clock.advance(121000);
      if (replace) {
        card().querySelector('[data-action="cancel"]').click();
        reply("A replacement");
      } else {
        for (const text of ["Please check again", "Please check"]) { field().value = text; env.fire(field(), "input"); }
      }
      answer({ ok: true });
      await env.clock.advance(1000);
      assert.ok(plugin.hasUnsavedWork(), "the unsent reply still prevents a reload");
      await view.onClose();
      const again = openView(env, env.ReminderView, plugin);
      try {
        await again.onOpen();
        await env.clock.advance(1000);
        assert.equal(again.contentEl.querySelector(FIELD)?.value, replace ? "A replacement" : "Please check");
      } finally { await again.onClose(); }
    });
  }
});

test("reopening the inbox keeps a pending reply locked and a successful post closes the live editor", async t => {
  let answer;
  await scene(t, { add: (request, posted) => new Promise(resolve => { posted.push(request); answer = resolve; }) }, async ({ view, reply, key, posted, plugin }, env) => {
    reply("Just once");
    key({ key: "Enter", ctrlKey: true });
    await env.clock.advance(100);
    await view.onClose();
    const again = openView(env, env.ReminderView, plugin);
    try {
      await again.onOpen();
      await env.clock.advance(1000);
      const field = again.contentEl.querySelector(FIELD);
      key({ key: "Enter", metaKey: true }, field);
      again.contentEl.querySelector('[data-action="send"]').click();
      await env.clock.advance(100);
      assert.equal(posted.length, 1);
      assert.ok(field.readOnly);
      answer({ ok: true });
      await env.clock.advance(1500);
      same(again.contentEl.querySelector(FIELD), null, "no stale composer remains in the reopened inbox");
      assert.ok(!plugin.hasUnsavedWork());
    } finally { await again.onClose(); }
  });
});

test("a send failure after reopening appears on the current reply and clears on retry", async t => {
  let reject, tries = 0;
  await scene(t, { add: () => ++tries === 1 ? new Promise((_, no) => { reject = no; }) : Promise.resolve({ ok: true }) }, async ({ view, reply, key, plugin }, env) => {
    reply("Try again");
    key({ key: "Enter", ctrlKey: true });
    await env.clock.advance(100);
    await view.onClose();
    const again = openView(env, env.ReminderView, plugin);
    try {
      await again.onOpen();
      await env.clock.advance(1000);
      env.host.app.workspace.trigger("orbit-language:changed");
      await env.clock.advance(1000);
      reject(new Error("Document thread changed. Review it before replying."));
      await env.clock.advance(1000);
      const field = again.contentEl.querySelector(FIELD), alert = again.contentEl.querySelector(".orbit-notify-composer [role=alert]");
      assert.ok(alert.textContent, "the new editor says why sending failed");
      assert.ok(!field.readOnly);
      assert.equal(field.value, "Try again");
      key({ key: "Enter", ctrlKey: true }, field);
      assert.equal(alert.textContent, "");
      await env.clock.advance(1000);
      assert.equal(tries, 2);
    } finally { await again.onClose(); }
  });
});

test("a key that belongs to an input method neither closes nor sends the reply", t => scene(t, {}, async ({ field, reply, key, posted }, env) => {
  const input = reply("第二段的数字需要改成 shuzi");
  key({ key: "Escape", isComposing: true });
  key({ key: "Escape", keyCode: 229 });
  key({ key: "Enter", metaKey: true, isComposing: true });
  await env.clock.advance(500);
  same(field(), input, "the reply field is the same element");
  assert.equal(input.value, "第二段的数字需要改成 shuzi");
  assert.deepEqual(posted, []);
}));

test("Escape puts a reply aside and Reply brings its text back; Cancel discards it; the focus returns to Reply", t => scene(t, {}, async ({ card, field, reply, redraw, key, doc }) => {
  reply("Half a sentence");
  key({ key: "Escape" });
  same(field(), null, "the reply field has left");
  same(doc.activeElement, card().querySelector('[data-action="reply"]'), "the focus returns to Reply");
  await redraw();
  same(field(), null, "a reply put aside stays aside when the card is drawn again");
  card().querySelector('[data-action="reply"]').click();
  assert.equal(field().value, "Half a sentence");
  card().querySelector('[data-action="cancel"]').click();
  same(doc.activeElement, card().querySelector('[data-action="reply"]'), "the focus returns to Reply");
  card().querySelector('[data-action="reply"]').click();
  assert.equal(field().value, "");
}));

test("why a reply was not sent stays in the composer with the text, also when the card changed while it was sent", t => scene(t, {
  add: (_request, _posted, env) => new Promise((resolve, reject) => env.clock.setTimeout(() => reject(new Error("Document thread changed. Review it before replying.")), 1500)),
}, async ({ card, field, reply, newer, redraw }, env) => {
  const input = reply("Line 4 is off by one");
  card().querySelector('[data-action="send"]').click();
  await newer();
  await env.clock.advance(2000);
  const reason = () => card().querySelector(".orbit-notify-composer [role=alert]")?.textContent || "";
  assert.notEqual(reason(), "");
  await redraw();
  assert.notEqual(reason(), "", "and through the next drawing");
  same(field(), input, "the reply field is the same element");
  assert.equal(input.value, "Line 4 is off by one");
  assert.equal(input.readOnly, false);
}));

test("a reply whose post gives no answer says so after two minutes and keeps its text; a late answer closes it only while the text is the one that was sent", async t => {
  for (const edited of [false, true]) {
    let answer = null;
    await scene(t, { add: () => new Promise(resolve => { answer = () => resolve({ ok: true }); }) }, async ({ card, field, reply }, env) => {
      const input = reply("Line 4 is off by one");
      card().querySelector('[data-action="send"]').click();
      await env.clock.advance(121000);
      assert.match(card().querySelector(".orbit-notify-composer [role=alert]").textContent, /不确定|not certain/);
      assert.equal(input.readOnly, false);
      if (edited) { input.value = "Line 4 and line 9 are off by one"; env.fire(input, "input"); }
      answer();
      await env.clock.advance(1000);
      assert.equal(field()?.value ?? "", edited ? "Line 4 and line 9 are off by one" : "");
    });
  }
});

test("a reply with text is unsaved work, so an update does not reload the plugin over it; an empty, sent or long forgotten one is not", t => scene(t, {}, async ({ plugin, card, field, reply, key }, env) => {
  const unsaved = () => plugin.hasUnsavedWork();
  assert.equal(unsaved(), false, "before any reply was opened");
  card().querySelector('[data-action="reply"]').click();
  assert.equal(unsaved(), false);
  reply("Half a sentence");
  assert.equal(unsaved(), true);
  key({ key: "Escape" });
  assert.equal(unsaved(), true, "a reply put aside lives in memory only");
  await env.clock.advance(13 * 3600000);
  assert.equal(unsaved(), false, "a forgotten reply does not hold updates back for good");
  card().querySelector('[data-action="reply"]').click();
  assert.equal(field().value, "Half a sentence", "but it is still there");
  field().value = "Half a sentence more";
  env.fire(field(), "input");
  assert.equal(unsaved(), true);
  card().querySelector('[data-action="send"]').click();
  await env.clock.advance(1000);
  assert.equal(unsaved(), false, "a sent reply is saved work");
}));
