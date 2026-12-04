"use strict";

const { t } = require("../../orbit-core/runtime/i18n");

function tasksFor(api) {
  const list = (api?.list("task") || []).filter(x => !Object.keys(x?.conflicts || {}).length).map(x => ({
    id: x.id,
    title: x.values.title || t("Untitled task"),
    ctx: x.source && !x.source.managed
      ? `${x.source.path}:${x.source.line + 1}`
      : [x.values.project, x.values.cycle, x.values.assignee ? `@${x.values.assignee}` : ""].filter(Boolean).join(" / "),
  })).sort((a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
  const counts = new Map(), totals = new Map(), seen = new Map();
  for (const x of list) counts.set(x.title, (counts.get(x.title) || 0) + 1);
  const labels = list.map(x => (counts.get(x.title) > 1 && x.ctx ? `${x.title} — ${x.ctx}` : x.title));
  for (const l of labels) totals.set(l, (totals.get(l) || 0) + 1);
  return list.map((x, i) => {
    const l = labels[i];
    let n = (seen.get(l) || 0) + 1;
    while (totals.has(`${l} (${n})`)) n++;
    seen.set(l, n);
    return { id: x.id, title: totals.get(l) > 1 ? `${l} (${n})` : l };
  });
}

module.exports = { tasksFor };
