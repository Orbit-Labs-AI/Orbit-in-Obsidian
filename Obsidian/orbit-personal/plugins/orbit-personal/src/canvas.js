"use strict";

const { STATUSES } = require("../../../core/constants");
const { t } = require("../../../../orbit-core/runtime/i18n");
const MAX_CANVAS_ITEMS = 200;
const STATUS_NAMES = Object.freeze({ backlog: "Backlog", todo: "To do", "in-progress": "In progress", "in-review": "In review", done: "Done", canceled: "Canceled" });
const INTRODUCTION = "Snapshot. Move cards freely; positions and captions do not change the tasks. Edit the linked note or use Orbit Board. Export again for a fresh layout; this file is never overwritten.";
const escape = text => String(text || "").replace(/[\\`*_{}[\]()#+.!|<>$]/g, "\\$&").replace(/[\r\n]+/g, " ");

function canvasData(records, { title = "Orbit tasks" } = {}) {
  if (!Array.isArray(records) || !records.length || records.length > MAX_CANVAS_ITEMS) throw new Error(t("Choose 1–200 tasks for a Canvas snapshot."));
  if (typeof title !== "string" || !title.trim() || title.length > 160) throw new Error("Canvas title must contain 1–160 characters.");
  if (new Set(records.map(record => record.id)).size !== records.length) throw new Error("Canvas task IDs must be unique.");
  const groups = STATUSES.map(status => ({ status, items: records.filter(record => record.values.status === status) })).filter(group => group.items.length);
  if (groups.reduce((total, group) => total + group.items.length, 0) !== records.length) throw new Error("Canvas contains an unsupported task status.");
  const nodes = [{ id: "snapshot", type: "text", x: 0, y: -210, width: 760, height: 170,
    text: `# ${escape(title)}\n\n${t(INTRODUCTION)}` }];
  const cards = [], edges = [], nodeIds = new Map();
  groups.forEach(({ status, items }, column) => {
    const x = column * 440;
    nodes.push({ id: `group-${status}`, type: "group", x, y: 0, width: 420, height: items.length * 350 + 70, label: t(STATUS_NAMES[status]) });
    items.forEach((record, row) => {
      const id = `task-${record.id}`, y = row * 350 + 50;
      nodeIds.set(record.id, id);
      const notePath = typeof record.values?.note === "string" && record.values.note.endsWith(".md")
        ? record.values.note
        : typeof record.source?.path === "string" && record.source.path.endsWith(".md") ? record.source.path : "";
      const caption = [`**${escape(record.values.title)}**`, t(STATUS_NAMES[status]), ...(notePath ? [t("The linked note is below.")] : [])];
      cards.push({ id, type: "text", x: x + 20, y, width: 380, height: 110, text: caption.join("\n\n") });
      if (notePath) {
        const file = { id: `source-${record.id}`, type: "file", x: x + 20, y: y + 120, width: 380, height: 200, file: notePath };
        if (record.source?.blockId && notePath === record.source.path) file.subpath = `#^${record.source.blockId}`;
        cards.push(file);
      }
    });
  });
  for (const record of records) for (const dependency of new Set(record.values.blockedBy || [])) {
    if (nodeIds.has(dependency)) edges.push({ id: `dependency-${dependency}-${record.id}`, fromNode: nodeIds.get(dependency), toNode: nodeIds.get(record.id), toEnd: "arrow", label: t("blocks") });
  }
  return { nodes: [...nodes, ...cards], edges };
}
module.exports = { canvasData, MAX_CANVAS_ITEMS };
