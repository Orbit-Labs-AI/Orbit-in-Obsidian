"use strict";

const { t } = require("../../orbit-core/runtime/i18n");
const { memberError } = require("../../orbit-core/runtime/error-text");
const { same, followTasks, assertNoteAccess, taskCreateTargetPath, taskIndexOf, plainTitleOf } = require("./ui");
const { changedSince, patchOf, pickedLinks } = require("./task-change");
const { taskRefusal } = require("./task-rights");

const ATTEMPTS = 3;
const turns = new WeakMap();

const actorOf = plugin => plugin.provider()?.getActor();
const refused = (task, code, text, fields = []) => Object.assign(memberError(text), { code, fields, refused: task && { id: task.id, title: plainTitleOf(task) } });

function inTurn(plugin, action) {
  const run = (turns.get(plugin) || Promise.resolve()).then(action);
  turns.set(plugin, run.catch(() => {}));
  return run;
}

const storedTask = (api, id) => { const task = api.get("task", id); return task ? followTasks(api, [task])[0] : null; };

function currentTask(plugin, api, id) {
  const task = storedTask(api, id), shown = taskIndexOf(plugin.snapshot().tasks)?.byId.get(id);
  return task && shown?.lifecycle ? { ...task, lifecycle: shown.lifecycle } : task;
}

function assertAllowed(task, refusal) { if (refusal) throw refused(task, refusal.code, refusal.text); }

async function admit(plugin, api, id, resolving) {
  let task = currentTask(plugin, api, id), refusal = taskRefusal(plugin, task, plugin.snapshot(), resolving);
  if (refusal?.code === "loading" && typeof api.access?.ready === "function") {
    try { await api.access.ready(); } catch {}
    task = currentTask(plugin, api, id);
    refusal = taskRefusal(plugin, task, plugin.snapshot(), resolving);
  }
  assertAllowed(task, refusal);
  return task;
}

function assertShown(task, change) {
  if (change.conflicts && !same(change.conflicts, task.conflicts || {})) {
    throw refused(task, "conflicts-changed", t("The conflict state changed. Review and explicitly reload the latest task; your inputs are kept."));
  }
  const fields = changedSince(task, change);
  if (fields.length || (change.heads && !same(change.heads, task.heads))) throw refused(task, "changed", t("The task changed since it was displayed. Review it and try again."), fields);
}

async function review(plugin, api, change) {
  const task = await admit(plugin, api, change.id, Boolean(change.conflicts));
  assertShown(task, change);
  return task;
}

async function readyFor(plugin, actor) {
  const api = await plugin.readyProvider(true);
  plugin.assertActor(actor);
  return api;
}

async function send(plugin, actor, change) {
  for (let attempt = 1; ; attempt++) {
    const api = await readyFor(plugin, actor), task = await review(plugin, api, change), patch = patchOf(task, change);
    if (!Object.keys(patch).length) return { task, saved: null, before: null };
    const options = {
      expectedHeads: task.heads, ...(patch.links ? { movedLinks: {}, chosenLinks: pickedLinks(change) } : {}), resolve: Object.keys(change.conflicts || {}).length > 0, onPending: change.onPending,
      beforeWrite: () => {
        plugin.assertActor(actor);
        const now = storedTask(api, change.id);
        if (!now) assertAllowed(now, taskRefusal(plugin, now, {}));
        assertShown(now, change);
      },
    };
    try {
      const saved = await (change.send ? change.send(api, task, options) : api.mutate("task", change.id, patch, options));
      plugin.notify();
      return { task: api.get("task", change.id) || null, saved, before: task.heads };
    } catch (error) {
      const now = api.get("task", change.id);
      if (attempt === ATTEMPTS || !now || same(now.heads, task.heads)) throw error;
    }
  }
}

function writeTask(plugin, id, change, { actor = actorOf(plugin) } = {}) {
  return inTurn(plugin, async () => {
    const planned = typeof change === "function", api = planned ? await readyFor(plugin, actor) : null;
    const task = planned ? await admit(plugin, api, id, false) : null;
    const changes = (planned ? change(task) : [change]).map(item => ({ id, ...item })), done = [];
    if (changes.length > 1) for (const item of changes) await review(plugin, api, item);
    for (const item of changes) {
      try { done.push(await send(plugin, actor, item)); }
      catch (error) { throw Object.assign(error, { written: done.some(result => result.before) }); }
    }
    return done[changes.findIndex(item => item.id === id)] || { task, saved: null, before: null };
  });
}

async function eachTask(plugin, ids, change, { actor = actorOf(plugin), failed = error => { throw error; } } = {}) {
  const byId = taskIndexOf(plugin.snapshot().tasks)?.byId, titleOf = id => plainTitleOf(byId?.get(id) || { values: {} });
  for (const [at, id] of ids.entries()) {
    try {
      plugin.assertActor(actor);
      await change(id, actor);
    } catch (error) {
      if (error.code === "account") return t("The account changed, so these tasks were left as they are: {items}", { items: ids.slice(at).map(titleOf).join(t(", ")) });
      failed(error, titleOf(id));
    }
  }
  return "";
}

async function createTask(plugin, { values, candidate = null, create, actor = actorOf(plugin) }) {
  const api = await readyFor(plugin, actor);
  const path = taskCreateTargetPath(plugin.app, api, plugin.snapshot(), values, { candidate });
  if (path) await assertNoteAccess(plugin.app, api, path, { action: "edit", actor });
  const beforeWrite = () => plugin.assertActor(actor);
  beforeWrite();
  const created = await create(api, { beforeWrite });
  plugin.notify();
  return created;
}

module.exports = { writeTask, eachTask, createTask };
