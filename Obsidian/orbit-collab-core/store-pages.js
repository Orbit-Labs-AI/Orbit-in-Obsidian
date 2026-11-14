"use strict";
// The pages the collaboration store writes about itself where they are missing: README pages for its root, for layout
// 2's groups and for the places people browse, and a README for the history packs. Identity's workspace writes them
// (ensureStore, ensurePackFolder); the store move tells them apart from pages that someone wrote or changed, which
// survive the move (store-move.js). Pure text helpers with no Obsidian imports; store-layout.js has the places.
const { GROUPS, rootOf, storePath } = require("./store-layout");

// README pages of the store's folders. Layout 1 keeps the pages it always wrote; layout 2 describes its groups.
const GROUP_TEXT = {
  team: "Team settings and people: team.json, the scan scope (scope.json), members.json and the member folder maps (folders/).",
  records: "What people open: task notes (tasks/), decision drafts (decisions/), Canvas snapshots (canvases/) and suite release records (releases/).",
  log: "The append-only log: journal events (events/) and history observations (history/) in one folder per month, their packs (packs/), deletion receipts (purged/) and flags (flags/).",
  state: "What devices and accounts know: account state (accounts/), device records (devices/), comment anchor hints (anchors/) and sync conflict records (conflicts/).",
  reports: "Agent run reports.",
};
function storeReadme(layout, root, folder) {
  if (layout !== 2) return folder === root ? "# Collaboration records\n\n[Tasks](tasks/README.md) · [Decision drafts](decisions/README.md) · [Indexes](index/README.md) · [History](history/README.md) · [Events](events/README.md) · [Canvas snapshots](canvases/README.md)\n\nMarkdown task notes are editable. Index snapshots are derived. History and journal events are append-only.\n"
    : `# ${folder.split("/").at(-1)}\n\nManaged collaboration records. Keep originals and both sides of conflicts.\n\n[Collaboration index](../README.md)\n`;
  if (folder === root) return `# Collaboration records\n\nThe Orbit collaboration suite keeps its shared records here, grouped by what they are. Markdown task notes are editable. Index snapshots are derived. History and journal events are append-only. Keep originals and both sides of conflicts.\n\n${GROUPS.map(group => `- [${group}](${group}/README.md): ${GROUP_TEXT[group]}`).join("\n")}\n- \`store.json\`: the layout marker. Its presence tells every Orbit build to read this layout.\n`;
  const relative = folder.slice(root.length + 1), depth = relative.split("/").length;
  if (depth === 1) return `# ${relative}\n\n${GROUP_TEXT[relative] || "Managed collaboration records."}\n\n[Collaboration index](../README.md)\n`;
  return `# ${folder.split("/").at(-1)}\n\nManaged collaboration records. Keep originals and both sides of conflicts.\n\n[${relative.split("/")[0]}](../README.md) · [Collaboration index](${"../".repeat(depth)}README.md)\n`;
}
// The README of the history packs links the history folder's README: its parent in layout 1, a sibling of packs/ in
// layout 2.
const packsReadme = layout => `# packs\n\nImmutable packs of settled history records: a body \`<uuid>.json\` with its index \`<uuid>.index.json\`. Orbit reads them together with the loose records. Never edit or remove them.\n\n[History](${layout === 2 ? "../../history/README.md" : "../README.md"})\n`;
// Legacy template from builds before 0.1.0-dev.8 so store-move still recognizes untouched pre-retirement tasks.base files.
const legacyTasksBase = layout => `filters:\n  and:\n    - 'file.inFolder("${storePath(layout, "tasks")}")'\n    - 'orbit_kind == "task"'\nproperties:\n  note.orbit_title:\n    displayName: Task\n  note.orbit_assignees:\n    displayName: Assigned to\n  note.orbit_status:\n    displayName: Status\nviews:\n  - type: table\n    name: Tasks\n    order:\n      - orbit_title\n      - orbit_assignees\n      - orbit_status\n      - orbit_priority\n      - orbit_due\n      - orbit_project\n      - orbit_decision\n      - file.name\n  - type: orbit-board\n    name: Board\n`;
// The folders whose README the store writes, root first; layout 2 adds its group folders before the places in them. The
// index place is dead since 0.1.0 (index snapshots stay on each device): its README is no longer written, and a
// maintainer's shared clean-up removes the folder once nothing else is in it.
function readmeFolders(layout) {
  const root = rootOf(layout), places = ["tasks", "history", "decisions", "events", "canvases", "memberFolders"].map(key => storePath(layout, key));
  return layout === 2 ? [root, ...GROUPS.map(group => `${root}/${group}`), ...places] : [root, ...places];
}
// What the store writes at a path in a layout (a README page without its front matter), or "" where it writes nothing.
function pageText(layout, path) {
  if (typeof path !== "string") return "";
  if (path === `${storePath(layout, "historyPacks")}/README.md`) return packsReadme(layout);
  const folder = path.endsWith("/README.md") ? path.slice(0, -"/README.md".length) : "";
  // Earlier builds wrote the index place's README: it still counts as the store's own page.
  return folder && (readmeFolders(layout).includes(folder) || folder === storePath(layout, "index")) ? storeReadme(layout, rootOf(layout), folder) : "";
}
// A page's text as pages are compared: without its front matter (the dates it was written on) and the destinations of
// its Markdown links (Obsidian rewrites them when pages move), line endings and outer white space aside.
const prose = text => String(text).replace(/\r\n?/g, "\n").replace(/^﻿?---\n[\s\S]*?\n---(?:\n|$)/, "")
  .replace(/\]\((?:<[^>\n]*>|(?:[^()\s]|\([^()\s]*\))*)(?:\s+"[^"\n]*")?\)/g, "]()").trim();
// Whether a page says what the store writes at its path in a layout (including legacy tasks.base files from < 0.1.0-dev.8).
function generatedPage(layout, path, text) {
  const page = pageText(layout, path) || (path === storePath(layout, "tasksBase") ? legacyTasksBase(layout) : "");
  return Boolean(page) && typeof text === "string" && prose(text) === prose(page);
}

module.exports = { GROUP_TEXT, storeReadme, packsReadme, readmeFolders, pageText, prose, generatedPage };
