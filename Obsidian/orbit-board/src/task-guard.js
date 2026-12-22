"use strict";

const { same, assigneesOf } = require("./ui");

const TASK_CHANGED = "The task changed since it was displayed. Review it and try again.";
const ACCOUNT_CHANGED = "The account changed before this was saved, so nothing was changed. Try again.";

const shownValue = (rec, field) => field === "archived" ? Boolean(rec?.values?.archived) : field === "assignees" ? assigneesOf(rec) : rec?.values?.[field] ?? "";
const sameField = (field, a, b) => same(a, b) || (field === "priority" && (a || "none") === (b || "none"));

function taskGuard(plugin, id, { actor, shown = {} }) {
  return () => {
    const api = plugin.provider();
    if (!api || api.getActor() !== actor) throw new Error(ACCOUNT_CHANGED);
    const task = id && api.get("task", id);
    for (const [field, value] of Object.entries(shown)) if (!sameField(field, shownValue(task, field), value)) throw new Error(TASK_CHANGED);
  };
}

module.exports = { shownValue, sameField, taskGuard };
