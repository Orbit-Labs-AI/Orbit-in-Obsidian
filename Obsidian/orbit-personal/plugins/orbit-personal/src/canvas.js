"use strict";

const { STATUSES } = require("../../../core/personal-tasks");
const MAX_CANVAS_ITEMS = 200;
const escape = text => String(text || "").replace(/[\\`*_{}\[\]()#+.!|<>$]/g, "\\$&").replace(/[\r\n]+/g, " ");

// A snapshot of tasks as a canvas: one column per status, a caption card per task and, below it, a file card of the note
// that holds it. JSON Canvas 1.0 only, never Obsidian's undocumented canvas internals. Positions and captions are a
// snapshot; the notes stay the source.
function canvasData(records, { title = "Orbit tasks" } = {}) {
  if (!Array.isArray(records) || !records.length || records.length > MAX_CANVAS_ITEMS) throw new Error("Choose 1–200 tasks for a Canvas snapshot.");
  if (typeof title !== "string" || !title.trim() || title.length > 160) throw new Error("Canvas title must contain 1–160 characters.");
  if (new Set(records.map(record => record.id)).size !== records.length) throw new Error("Canvas task IDs must be unique.");
  const groups = STATUSES.map(status => ({ status, items: records.filter(record => record.values.status === status) })).filter(group => group.items.length);
  if (groups.reduce((total, group) => total + group.items.length, 0) !== records.length) throw new Error("Canvas contains an unsupported task status.");
  const nodes = [{ id: "snapshot", type: "text", x: 0, y: -210, width: 760, height: 170,
    text: `# ${escape(title)}\n\nSnapshot. Move cards freely; positions and captions do not change the tasks. Edit the linked Markdown file or use Orbit Board. Export again for a fresh layout; this file is never overwritten.` }];
  const cards = [], edges = [], nodeIds = new Map();
  groups.forEach(({ status, items }, column) => {
    const x = column * 440;
    nodes.push({ id: `group-${status}`, type: "group", x, y: 0, width: 420, height: items.length * 350 + 70, label: status });
    items.forEach((record, row) => {
      const id = `task-${record.id}`, y = row * 350 + 50;
      cards.push({ id, type: "text", x: x + 20, y, width: 380, height: 110, text: `**${escape(record.values.title)}**\n\n${escape(record.values.status)}\n\nLinked source below` });
      nodeIds.set(record.id, id);
      const file = { id: `source-${record.id}`, type: "file", x: x + 20, y: y + 120, width: 380, height: 200, file: record.source.path };
      if (record.source.blockId) file.subpath = `#^${record.source.blockId}`;
      cards.push(file);
    });
  });
  for (const record of records) for (const dependency of new Set(record.values.blockedBy || [])) {
    if (nodeIds.has(dependency)) edges.push({ id: `dependency-${dependency}-${record.id}`, fromNode: nodeIds.get(dependency), toNode: nodeIds.get(record.id), toEnd: "arrow", label: "blocks" });
  }
  return { nodes: [...nodes, ...cards], edges };
}
module.exports = { canvasData, MAX_CANVAS_ITEMS };
