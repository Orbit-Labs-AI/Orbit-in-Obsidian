"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { viewsEnv, inboxPlugin, openView, activityRow } = require("./views-env.cjs");

const BUSY = "EBUSY: resource busy or locked, open 'C:\\Users\\bob\\TeamHub\\Notes\\Report.md'";
const PLAIN = "没有完成（EBUSY）。详细信息已记入 Orbit 诊断。";
const busy = async () => { throw Object.assign(new Error(BUSY), { code: "EBUSY", errno: -4082, syscall: "open" }); };

async function scene(t) {
  const env = await viewsEnv(t), plugin = inboxPlugin(env, { inbox: [activityRow(1)] }), sink = env.source("orbit-core/runtime/diagnostics.js").sinkOf(env.app);
  const causes = () => sink.recent(500, { plugin: "orbit" }).filter(record => record.event === "notify.action-failed").map(record => [record.data.action, record.data.error.message]);
  const notices = () => [...env.dom.document.querySelectorAll(".notice")].map(notice => notice.textContent);
  return { env, plugin, causes, notices };
}

test("an action of the inbox that the system refuses says so in plain words, on the card or above the list, and the diagnostics get the cause", async t => {
  const { env, plugin, causes } = await scene(t), view = openView(env, env.ReminderView, plugin);
  await view.onOpen();
  await env.clock.advance(1000);
  plugin.openActivity = plugin.refresh = busy;
  env.fire(view.contentEl.querySelector(".orbit-notify-row"), "click", { button: 0 });
  await env.clock.advance(1000);
  assert.equal(view.contentEl.querySelector(".orbit-notify-row .orbit-notify-row-error").textContent, PLAIN);
  view.contentEl.querySelector(".orbit-notify-refresh").click();
  await env.clock.advance(1000);
  assert.match(view.contentEl.querySelector('[data-banner="view-error"]').textContent, /^没有完成（EBUSY）/);
  assert.deepEqual(causes(), [["open", BUSY], ["header", BUSY]]);
  await view.onClose();
});

test("Team activity, the settings and a command say it the same way", async t => {
  const { env, plugin, causes, notices } = await scene(t), board = openView(env, env.BulletinView, plugin);
  await board.act(busy);
  assert.deepEqual([notices(), causes()], [[PLAIN], [["activity", BUSY]]]);
  const { NotifySettings } = env.source("orbit-notify/src/settings-tab.js"), settings = new NotifySettings(env.app, plugin);
  settings.errorEl = env.dom.document.createElement("p");
  settings.run(busy);
  await env.clock.settle();
  assert.deepEqual([settings.errorEl.textContent, causes().at(-1)], [PLAIN, ["settings", BUSY]]);
  const logged = [];
  plugin.logger = { warn: (event, data) => logged.push([event, data.error]), dispose: async () => {} };
  for (let i = 0; i < 2; i++) await plugin.run(busy);
  assert.deepEqual([notices().slice(1), plugin.lastError], [[PLAIN, PLAIN], PLAIN]);
  assert.deepEqual(logged, [["notify.failed", BUSY]], "the same failure is written down once");
});

test("a reason that Orbit gives stays as it is, also one that names a person or a page", async t => {
  const { env, plugin, causes, notices } = await scene(t), board = openView(env, env.BulletinView, plugin);
  const { memberError } = env.source("orbit-core/runtime/error-text.js");
  await board.act(async () => { throw new Error("This page is no longer available."); });
  await board.act(async () => { throw memberError("“计划”由 @alice 负责。"); });
  assert.deepEqual([notices(), causes()], [["此页面已不可用。", "“计划”由 @alice 负责。"], []]);
  await plugin.run(async () => { throw new Error("This page is no longer available."); });
  assert.equal(plugin.lastError, "This page is no longer available.", "kept as a key, so it follows a change of the language");
});
