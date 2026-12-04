"use strict";

const { STATUSES } = require("../orbit-core/collab/core-constants");
const MAX_CANVAS_ITEMS = 200;
const escape = text => String(text || "").replace(/[\\`*_{}[\]()#+.!|<>$]/g, "\\$&").replace(/[\r\n]+/g, " ");

function statusOf(record) {
  if (record.nativeKind === "mention" || record.nativeKind === "request") return "candidates";
  const s = record.values?.status;
  return !s || record.nativeKind === "todo" ? "todo" : s;
}

function canvasData(records, { title = "Orbit tasks", actor = "" } = {}) {
  if (!Array.isArray(records) || !records.length || records.length > MAX_CANVAS_ITEMS) throw new Error("Choose 1–200 tasks or candidates for a Canvas snapshot.");
  if (typeof title !== "string" || !title.trim() || title.length > 160) throw new Error("Canvas title must contain 1–160 characters.");
  if (new Set(records.map(r => r.id)).size !== records.length) throw new Error("Canvas task IDs must be unique.");
  const groups = [...STATUSES, "candidates"].map(status => ({ status, items: records.filter(r => statusOf(r) === status) })).filter(g => g.items.length);
  if (groups.reduce((s, g) => s + g.items.length, 0) !== records.length) throw new Error("Canvas contains an unsupported task status.");
  const nodes = [{
    id: "snapshot", type: "text", x: 0, y: -210, width: 760, height: 170,
    text: `# ${escape(title)}\n\nSnapshot by @${escape(actor)}. Move cards freely; positions and captions do not update task status or people.`
      + " Edit the linked Markdown file or use Orbit Board. Export again for a fresh layout; this file is never overwritten.",
  }];
  const cards = [], edges = [], nodeIds = new Map();
  groups.forEach(({ status, items }, col) => {
    const x = col * 440;
    nodes.push({ id: `group-${status}`, type: "group", x, y: 0, width: 420, height: items.length * 350 + 70, label: status === "candidates" ? "Mentions & requests" : status });
    items.forEach((r, row) => {
      const id = `task-${r.id}`, y = row * 350 + 50;
      const people = r.assignees || (r.values?.assignee ? [r.values.assignee] : []);
      const shownStatus = statusOf(r) === "candidates" ? (r.values?.status || "todo") : statusOf(r);
      const peopleText = people.map(l => `@${escape(l)}`).join(" · ") || "Unassigned";
      const footer = r.source ? "Linked source below" : "Legacy task snapshot; edit in Orbit Board";
      const caption = `**${escape(r.values?.title)}**\n\n${peopleText} · ${escape(shownStatus)}\n\n${footer}`;
      cards.push({ id, type: "text", x: x + 20, y, width: 380, height: 110, text: caption });
      nodeIds.set(r.id, id);
      if (r.source) {
        const file = { id: `source-${r.id}`, type: "file", x: x + 20, y: y + 120, width: 380, height: 200, file: r.source.path };
        if (r.source.blockId) file.subpath = `#^${r.source.blockId}`;
        cards.push(file);
      }
    });
  });
  for (const r of records) for (const dep of new Set(r.values?.blockedBy || [])) {
    if (nodeIds.has(dep)) edges.push({ id: `dependency-${dep}-${r.id}`, fromNode: nodeIds.get(dep), toNode: nodeIds.get(r.id), toEnd: "arrow", label: "blocks" });
  }
  return { nodes: [...nodes, ...cards], edges };
}

module.exports = { canvasData, MAX_CANVAS_ITEMS };
