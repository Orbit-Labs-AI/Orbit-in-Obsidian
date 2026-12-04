"use strict";
const { GROUPS, rootOf, storePath } = require("./store-layout");

const GROUP_TEXT = {
  team: "Team settings and people: team.json, the scan scope (scope.json), members.json and the member folder maps (folders/).",
  records: "What people open: task notes (tasks/), decision drafts (decisions/), Canvas snapshots (canvases/) and suite release records (releases/).",
  log: "The append-only log: journal events (events/) and history observations (history/) in one folder per month, their packs (packs/), deletion receipts (purged/) and flags (flags/).",
  state: "What devices and accounts know: account state (accounts/), device records (devices/), comment anchor hints (anchors/) and sync conflict records (conflicts/).",
  reports: "Agent run reports.",
};
function storeReadme(layout, root, folder) {
  if (layout !== 2) {
    if (folder === root) {
      return [
        "# Collaboration records",
        "",
        "[Tasks](tasks/README.md) · [Decision drafts](decisions/README.md) · [Indexes](index/README.md)"
          + " · [History](history/README.md) · [Events](events/README.md) · [Canvas snapshots](canvases/README.md)",
        "",
        "Markdown task notes are editable. Index snapshots are derived. History and journal events are append-only.",
        "",
      ].join("\n");
    }
    return `# ${folder.split("/").at(-1)}\n\nManaged collaboration records. Keep originals and both sides of conflicts.\n\n[Collaboration index](../README.md)\n`;
  }
  if (folder === root) {
    return [
      "# Collaboration records",
      "",
      "The Team edition of Orbit in Obsidian keeps its shared records here, grouped by what they are."
        + " Markdown task notes are editable. Index snapshots are derived. History and journal events are append-only."
        + " Keep originals and both sides of conflicts.",
      "",
      ...GROUPS.map(group => `- [${group}](${group}/README.md): ${GROUP_TEXT[group]}`),
      "- `store.json`: the layout marker. Its presence tells every Orbit build to read this layout.",
      "",
    ].join("\n");
  }
  const relative = folder.slice(root.length + 1);
  const depth = relative.split("/").length;
  if (depth === 1) return `# ${relative}\n\n${GROUP_TEXT[relative] || "Managed collaboration records."}\n\n[Collaboration index](../README.md)\n`;
  return `# ${folder.split("/").at(-1)}\n\nManaged collaboration records. Keep originals and both sides of conflicts.\n\n`
    + `[${relative.split("/")[0]}](../README.md) · [Collaboration index](${"../".repeat(depth)}README.md)\n`;
}
const packsReadme = layout => [
  "# packs",
  "",
  "Immutable packs of settled history records: a body `<uuid>.json` with its index `<uuid>.index.json`."
    + " Orbit reads them together with the loose records. Never edit or remove them.",
  "",
  `[History](${layout === 2 ? "../../history/README.md" : "../README.md"})`,
  "",
].join("\n");
const legacyTasksBase = layout => [
  "filters:",
  "  and:",
  `    - 'file.inFolder("${storePath(layout, "tasks")}")'`,
  '    - \'orbit_kind == "task"\'',
  "properties:",
  "  note.orbit_title:",
  "    displayName: Task",
  "  note.orbit_assignees:",
  "    displayName: Assigned to",
  "  note.orbit_status:",
  "    displayName: Status",
  "views:",
  "  - type: table",
  "    name: Tasks",
  "    order:",
  "      - orbit_title",
  "      - orbit_assignees",
  "      - orbit_status",
  "      - orbit_priority",
  "      - orbit_due",
  "      - orbit_project",
  "      - orbit_decision",
  "      - file.name",
  "  - type: orbit-board",
  "    name: Board",
  "",
].join("\n");
function readmeFolders(layout) {
  const root = rootOf(layout), places = ["tasks", "history", "decisions", "events", "canvases", "memberFolders"].map(key => storePath(layout, key));
  return layout === 2 ? [root, ...GROUPS.map(group => `${root}/${group}`), ...places] : [root, ...places];
}
function pageText(layout, path) {
  if (typeof path !== "string") return "";
  if (path === `${storePath(layout, "historyPacks")}/README.md`) return packsReadme(layout);
  const folder = path.endsWith("/README.md") ? path.slice(0, -"/README.md".length) : "";
  return folder && (readmeFolders(layout).includes(folder) || folder === storePath(layout, "index")) ? storeReadme(layout, rootOf(layout), folder) : "";
}
const prose = text => String(text).replace(/\r\n?/g, "\n").replace(/^\uFEFF?---\n[\s\S]*?\n---(?:\n|$)/, "")
  .replace(/\]\((?:<[^>\n]*>|(?:[^()\s]|\([^()\s]*\))*)(?:\s+"[^"\n]*")?\)/g, "]()").trim();
function generatedPage(layout, path, text) {
  const page = pageText(layout, path) || (path === storePath(layout, "tasksBase") ? legacyTasksBase(layout) : "");
  return Boolean(page) && typeof text === "string" && prose(text) === prose(page);
}

module.exports = { storeReadme, packsReadme, readmeFolders, pageText, prose, generatedPage };
