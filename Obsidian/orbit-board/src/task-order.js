"use strict";

const { t } = require("../../orbit-core/runtime/i18n");
const { between, rank, same, canWriteTask, conflicted, isQuarantinedTask, plainTitleOf, errorText } = require("./ui");

const changed = "The target position changed or is filtered out. Retry the move.";
const entry = (task, value) => ({
  id: task.id, heads: [...task.heads], parentId: task.values.parentId || "", previous: rank(task), value,
});

function rankPlan(order, index) {
  const moved = order[index];
  if (!moved) throw new Error(changed);
  try { return [entry(moved, between(order[index - 1], order[index + 1]))]; }
  catch {
    let left = Math.max(0, index - 1), right = Math.min(order.length - 1, index + 1);
    for (;;) {
      while (left && rank(order[left - 1]) === rank(order[left])) left--;
      while (right + 1 < order.length && rank(order[right + 1]) === rank(order[right])) right++;
      const count = right - left + 1;
      const lo = left ? rank(order[left - 1]) : null, hi = right + 1 < order.length ? rank(order[right + 1]) : null;
      const step = lo === null || hi === null ? 1024 : (hi - lo) / (count + 1);
      const start = lo ?? (hi === null ? 0 : hi - step * (count + 1));
      const plan = order.slice(left, right + 1).map((task, i) => entry(task, start + step * (i + 1)));
      if (plan.every(({ value }, i) => Number.isFinite(value) && value > (i ? plan[i - 1].value : lo ?? -Infinity) && (hi === null || value < hi))) return plan;
      left = Math.max(0, left - 1);
      right = Math.min(order.length - 1, right + 1);
    }
  }
}

async function saveRanks(plugin, api, actor, plan, movedId, patch = {}) {
  const check = item => {
    const task = api.get("task", item.id), snap = plugin.snapshot();
    if (plugin.provider() !== api || api.getActor() !== actor || !task || !same(task.heads, item.heads)
      || (task.values.parentId || "") !== item.parentId || rank(task) !== item.previous) throw new Error(changed);
    if (!snap.canWrite || conflicted(task) || isQuarantinedTask(snap, task) || (task.source && !task.source.managed)
      || !canWriteTask(task, actor, false, api, plugin.app)) throw new Error(t("To change this order you need permission to reorder “{title}”.", { title: plainTitleOf(task) }));
  };
  for (const item of plan) check(item);
  let written = false;
  try {
    for (const item of plan) {
      check(item);
      const fields = item.id === movedId ? { ...patch } : {};
      if (item.previous !== item.value) fields.rank = item.value;
      if (!Object.keys(fields).length) continue;
      await api.mutate("task", item.id, fields, { expectedHeads: item.heads });
      written = true;
    }
  } catch (error) {
    if (!written) throw error;
    throw new Error(t("Only part of the order was saved. Review the list before retrying: {reason}", { reason: errorText(error) }));
  } finally { if (written) plugin.notify(); }
}

module.exports = { rankPlan, saveRanks };
