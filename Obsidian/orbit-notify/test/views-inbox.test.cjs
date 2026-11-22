"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { viewsEnv, identityApi, memoryStore, activityRow, inboxPlugin, openView, notReady, hex } = require("./views-env.cjs");

const rowsOf = view => view.contentEl.querySelectorAll(".orbit-notify-row:not(.is-snapshot)");
const countBuilds = view => {
  const counts = { activity: 0, todo: 0 };
  for (const name of ["activityRow", "todoRow"]) {
    const build = view[name].bind(view);
    view[name] = (...args) => { counts[name === "activityRow" ? "activity" : "todo"]++; return build(...args); };
  }
  return counts;
};

test("the inbox's onOpen returns while Identity's reminders are still pending, with its header and a skeleton on screen", async () => {
  const env = await viewsEnv();
  try {
    const plugin = inboxPlugin(env, { snapshot: () => new Promise(() => {}) });
    const view = openView(env, env.ReminderView, plugin);
    let opened = false;
    void view.onOpen().then(() => { opened = true; });
    await env.drain();
    assert.equal(opened, true);
    assert.ok(view.contentEl.querySelector(".orbit-notify-header .orbit-ui-toolbar"));
    assert.ok(view.contentEl.querySelector(".orbit-notify-list .orbit-ui-skeleton"));
    assert.equal(view.contentEl.querySelector("[role=alert]"), null);
    await view.onClose();
  } finally { env.done(); }
});

test("while Identity starts the inbox shows its loading state instead of an error, and its rows once the reminders arrive", async () => {
  const env = await viewsEnv();
  try {
    let ready = false;
    const api = identityApi();
    const plugin = inboxPlugin(env, { api, inbox: [activityRow(1), activityRow(2)] });
    const live = plugin.snapshot;
    plugin.snapshot = () => (ready ? live() : Promise.reject(notReady("Local reminders are not ready.")));
    const view = openView(env, env.ReminderView, plugin);
    await view.onOpen();
    await env.advance(5000);
    assert.equal(view.contentEl.querySelector("[role=alert]"), null);
    assert.equal(view.contentEl.querySelector(".orbit-ui-empty"), null);
    assert.ok(view.contentEl.querySelector(".orbit-ui-skeleton"));
    ready = true;
    env.host.app.workspace.trigger("orbit-identity:loaded");
    await env.advance(2000);
    assert.equal(rowsOf(view).length, 2);
    assert.equal(view.contentEl.querySelector(".orbit-ui-skeleton"), null);
    await view.onClose();
  } finally { env.done(); }
});

test("an Identity that stays unavailable past the start shows the error state", async () => {
  const env = await viewsEnv();
  try {
    const plugin = inboxPlugin(env, { snapshot: () => Promise.reject(notReady("Local reminders are not ready.")) });
    const view = openView(env, env.ReminderView, plugin);
    await view.onOpen();
    await env.advance(61000);
    assert.ok(view.contentEl.querySelector("[data-banner=identity][role=alert]"));
    assert.equal(view.contentEl.querySelector(".orbit-ui-skeleton"), null);
    await view.onClose();
  } finally { env.done(); }
});

test("a load that never answers ends its indicator: past the start it shows the error state", async () => {
  const env = await viewsEnv();
  try {
    const plugin = inboxPlugin(env, { snapshot: () => new Promise(() => {}) });
    const view = openView(env, env.ReminderView, plugin);
    await view.onOpen();
    await env.advance(80000);
    assert.equal(view.contentEl.querySelector(".orbit-ui-skeleton"), null);
    assert.equal(view.contentEl.querySelector(".orbit-ui-progress-line"), null);
    assert.ok(view.contentEl.querySelector("[data-banner=identity]"));
    await view.onClose();
  } finally { env.done(); }
});

test("the device's inbox snapshot paints the last rows at once on the next open, before Identity answers", async () => {
  const env = await viewsEnv();
  try {
    const api = identityApi();
    const first = inboxPlugin(env, { api, inbox: [activityRow(1), activityRow(2), activityRow(3)] });
    const view = openView(env, env.ReminderView, first);
    await view.onOpen();
    await env.settle();
    assert.equal(rowsOf(view).length, 3);
    const titles = [...rowsOf(view)].map(row => row.querySelector(".orbit-notify-card-title").textContent);
    await view.onClose();
    const second = inboxPlugin(env, { api, snapshot: () => new Promise(() => {}) });
    const again = openView(env, env.ReminderView, second);
    await again.onOpen();
    const stored = again.contentEl.querySelectorAll(".orbit-notify-row.is-snapshot");
    assert.deepEqual([...stored].map(row => row.querySelector(".orbit-notify-card-title").textContent), titles);
    assert.equal(again.contentEl.querySelector(".orbit-ui-skeleton"), null);
    assert.ok(again.contentEl.querySelector(".orbit-ui-progress-line"));
    await again.onClose();
  } finally { env.done(); }
});

test("another identity's stored inbox never paints", async () => {
  const env = await viewsEnv();
  try {
    const first = inboxPlugin(env, { api: identityApi({ actor: "bob" }), inbox: [activityRow(1)] });
    const view = openView(env, env.ReminderView, first);
    await view.onOpen();
    await env.settle();
    await view.onClose();
    const second = inboxPlugin(env, { api: identityApi({ actor: "carol" }), snapshot: () => new Promise(() => {}) });
    const again = openView(env, env.ReminderView, second);
    await again.onOpen();
    assert.equal(again.contentEl.querySelectorAll(".orbit-notify-row").length, 0);
    assert.ok(again.contentEl.querySelector(".orbit-ui-skeleton"));
    await again.onClose();
  } finally { env.done(); }
});

test("an epoch in which no shown row changed builds no row, and a change to one row's facts rebuilds that row only", async () => {
  const env = await viewsEnv();
  try {
    const inbox = Array.from({ length: 12 }, (_, index) => activityRow(index + 1));
    const plugin = inboxPlugin(env, { inbox });
    const view = openView(env, env.ReminderView, plugin);
    await view.onOpen();
    await env.settle();
    const before = [...rowsOf(view)];
    assert.equal(before.length, 12);
    const builds = countBuilds(view);
    plugin.epoch++;
    await view.render(true);
    await env.settle();
    assert.equal(builds.activity, 0);
    assert.deepEqual([...rowsOf(view)], before);
    const facts = plugin.facts.bind(plugin);
    plugin.facts = (row, activity, api) => (row.id === inbox[4].id ? { ...facts(row, activity, api), context: [{ text: "Renamed", tone: "gray" }] } : facts(row, activity, api));
    plugin.epoch++;
    await view.render(true);
    await env.settle();
    assert.equal(builds.activity, 1);
    assert.deepEqual([...rowsOf(view)].filter(row => !before.includes(row)).map(row => row.dataset.id), [inbox[4].id]);
    await view.onClose();
  } finally { env.done(); }
});

test("a sync-conflict to-do shows Orbit Sync's card alone, without Notify's own title line and Resolve button", async () => {
  const env = await viewsEnv();
  try {
    const conflict = { id: hex(77), kind: "sync", category: "sync-conflict", targetId: "c1", title: "Plan", reason: "Sync conflict", sourcePath: "Notes/Plan.md", due: "" };
    const plugin = inboxPlugin(env, { reminders: [conflict], store: memoryStore({ "ui:tab": "todo" }) });
    plugin.syncApi = () => ({ renderConflict: (box, id) => { const card = box.ownerDocument.createElement("div"); card.className = "orbit-sync-card"; card.dataset.conflict = id; box.appendChild(card); return card; }, openConflict: async () => {} });
    const view = openView(env, env.ReminderView, plugin);
    await view.onOpen();
    await env.settle();
    const row = view.contentEl.querySelector(`.orbit-notify-row[data-id="${conflict.id}"]`);
    assert.ok(row.classList.contains("is-conflict"));
    assert.ok(row.querySelector(".orbit-sync-card[data-conflict=c1]"));
    assert.equal(row.querySelector(".orbit-notify-card-top"), null);
    assert.equal(row.querySelector('[data-action="resolve"]'), null);
    await view.onClose();
  } finally { env.done(); }
});

test("a row that is read leaves its pane at once: the list updates without waiting, and the leaving row fades without reading layout", async () => {
  const env = await viewsEnv();
  try {
    const inbox = [activityRow(1), activityRow(2), activityRow(3, { read: true })];
    const plugin = inboxPlugin(env, { inbox });
    plugin.setPaneOpen("activity", "read", true);
    const view = openView(env, env.ReminderView, plugin);
    await view.onOpen();
    await env.settle();
    const leaving = view.contentEl.querySelector(`.orbit-notify-row[data-id="${inbox[1].id}"]`);
    const section = leaving.dataset.section;
    let rowReads = 0;
    for (const row of view.contentEl.querySelectorAll(".orbit-notify-row")) {
      for (const name of ["offsetHeight", "offsetTop", "clientHeight", "scrollHeight"]) Object.defineProperty(row, name, { configurable: true, get() { rowReads++; return 0; } });
      row.getClientRects = () => { rowReads++; return []; };
      row.getBoundingClientRect = () => { rowReads++; return { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 }; };
    }
    plugin.markActivity([inbox[1].id], true);
    await view.render(true);
    assert.equal(rowReads, 0);
    const moved = view.contentEl.querySelector(`.orbit-notify-pane[data-pane="read"] .orbit-notify-row[data-id="${inbox[1].id}"]`);
    assert.ok(moved);
    assert.ok(leaving.classList.contains("is-leaving"));
    assert.equal(leaving.style.height || "", "");
    await env.advance(150);
    assert.equal(leaving.isConnected, false);
    assert.equal(view.contentEl.querySelector(`.orbit-notify-pane[data-pane="${section}"] .orbit-notify-row[data-id="${inbox[1].id}"]`), null);
    await view.onClose();
  } finally { env.done(); }
});

test("the Read pane's end marker watches for the view only once the rows above it are drawn, so 80 read rows open with one page", async () => {
  const env = await viewsEnv();
  try {
    const watchedAt = [];
    env.host.document.defaultView.IntersectionObserver = class {
      observe(target) { if (target.classList.contains("orbit-ui-sentinel")) watchedAt.push(target.parentNode.querySelectorAll(".orbit-notify-row").length); }
      unobserve() {}
      disconnect() {}
    };
    const inbox = Array.from({ length: 80 }, (_, index) => activityRow(index + 1, { read: true }));
    const plugin = inboxPlugin(env, { inbox });
    plugin.setPaneOpen("activity", "read", true);
    const view = openView(env, env.ReminderView, plugin);
    await view.onOpen();
    await env.settle();
    const pane = view.contentEl.querySelector('.orbit-notify-pane[data-pane="read"]');
    assert.equal(pane.querySelectorAll(".orbit-notify-row").length, 30);
    assert.ok(watchedAt.length >= 1);
    assert.deepEqual(watchedAt.filter(rows => rows !== 30), [], `the end marker started watching with ${watchedAt.join(", ")} rows above it`);
    await view.onClose();
  } finally { env.done(); }
});

test("a banner keeps its element across renders that do not change it, so a press or keyboard focus on it survives", async () => {
  const env = await viewsEnv();
  try {
    const plugin = inboxPlugin(env, { inbox: [activityRow(1)] });
    plugin.bannerState = () => "untested";
    const view = openView(env, env.ReminderView, plugin);
    await view.onOpen();
    await env.settle();
    const banner = view.contentEl.querySelector("[data-banner=banners]");
    const button = banner.querySelector("button");
    button.focus();
    plugin.epoch++;
    await view.render(true);
    assert.equal(view.contentEl.querySelector("[data-banner=banners]"), banner);
    assert.equal(button.isConnected, true);
    assert.equal(env.host.document.activeElement, button);
    await view.onClose();
  } finally { env.done(); }
});

test("a language switch relabels the inbox's tabs", async () => {
  const env = await viewsEnv();
  try {
    let language = "zh-CN";
    env.i18n.configureI18n(() => language);
    const plugin = inboxPlugin(env, { inbox: [activityRow(1)] });
    const view = openView(env, env.ReminderView, plugin);
    await view.onOpen();
    await env.settle();
    const label = () => view.contentEl.querySelector('.orbit-notify-tabs [data-tab="todo"]').textContent;
    assert.match(label(), /待办/);
    language = "en";
    env.host.app.workspace.trigger("orbit-language:changed");
    await env.settle();
    assert.match(label(), /To-do/);
    await view.onClose();
  } finally { env.done(); }
});

test("a header action whose button left the document before its task ended leaves no busy state on it", async () => {
  const env = await viewsEnv();
  try {
    const plugin = inboxPlugin(env, { inbox: [activityRow(1)] });
    let finish;
    plugin.refresh = () => new Promise(resolve => { finish = resolve; });
    const view = openView(env, env.ReminderView, plugin);
    await view.onOpen();
    await env.settle();
    const button = view.shell.refresh;
    env.fire(button, "click");
    await env.advance(500);
    assert.equal(button.getAttribute("aria-busy"), "true");
    button.remove();
    finish();
    await env.settle();
    assert.equal(button.getAttribute("aria-busy"), null);
    assert.equal(button.getAttribute("aria-disabled"), null);
    assert.equal(button.querySelector(".orbit-ui-spinner"), null);
    await view.onClose();
  } finally { env.done(); }
});

test("a workspace change that names no changed record or document redraws nothing; Identity's reminder changes and real workspace changes do", async () => {
  const env = await viewsEnv();
  try {
    const plugin = inboxPlugin(env, { inbox: [activityRow(1)] });
    const view = openView(env, env.ReminderView, plugin);
    await view.onOpen();
    await env.settle();
    let queued = 0;
    const queue = view.queue.bind(view);
    view.queue = (...args) => { queued++; return queue(...args); };
    const quiet = { records: { changed: [], removed: [], headsOnly: ["x"] }, documents: { changed: [], removed: [] }, recordsRevision: 1, documentsRevision: 1 };
    env.host.app.workspace.trigger("orbit-workspace:changed", quiet);
    assert.equal(queued, 0);
    env.host.app.workspace.trigger("orbit-workspace:changed", { ...quiet, records: { changed: ["task-1"], removed: [], headsOnly: [] }, recordsRevision: 2 });
    assert.equal(queued, 1);
    env.host.app.workspace.trigger("orbit-workspace:changed");
    assert.equal(queued, 2, "an event without a payload is read as a change");
    env.host.app.workspace.trigger("orbit-reminders:changed");
    assert.equal(queued, 3);
    await env.settle();
    await view.onClose();
  } finally { env.done(); }
});
