"use strict";

const { t } = require("../../orbit-core/runtime/i18n");
const { memberError } = require("../../orbit-core/runtime/error-text");
const { between, rank, plainTitleOf, errorText } = require("./ui");

const MOVED = "The target position changed or is filtered out. Retry the move.";
const notYours = title => memberError(t("To change this order you need permission to reorder “{title}”.", { title }));
const entry = (task, value) => ({ task, id: task.id, parentId: task.values.parentId || "", previous: rank(task), value });

function rankPlan(order, index) {
  const moved = order[index];
  if (!moved) throw new Error(MOVED);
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

function orderChanges(plan, own) {
  if (!plan.length) return [own];
  return plan.map(({ task, id, parentId, previous, value }) => {
    if (task.source && !task.source.managed) throw notYours(plainTitleOf(task));
    return id === own.id ? { ...own, set: { ...own.set, rank: value } } : { id, set: { rank: value }, shown: { parentId, rank: previous } };
  });
}

function orderRefusal(error, movedId) {
  if (error.written) return memberError(t("Only part of the order was saved. Review the list before retrying: {reason}", { reason: errorText(error) }), error);
  if (!error.refused || error.refused.id === movedId) return error;
  return ["changed", "missing"].includes(error.code) ? new Error(MOVED) : notYours(error.refused.title);
}

module.exports = { rankPlan, orderChanges, orderRefusal };
