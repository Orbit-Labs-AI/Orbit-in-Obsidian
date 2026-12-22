"use strict";

const AGENT_FOLDERS = Object.freeze({
  archive: Object.freeze(["Archive"]),
  attachments: Object.freeze(["Attachments", "attachments"]),
  store: Object.freeze(["Collaboration", "collaboration"]),
  guides: Object.freeze(["Guides", "guides", "materials"]),
  memory: Object.freeze(["Memory", "memory"]),
  templates: Object.freeze(["Templates", "templates"]),
  tools: Object.freeze(["Tools", "tools"]),
});

const TEAM_CONFIG = "obsidian";
const PRIVATE_FOLDER = "私有", ROOT_FOLDERS_NEVER_MAPPED = Object.freeze([...AGENT_FOLDERS.archive, PRIVATE_FOLDER]);
const lower = v => String(v).toLowerCase();

function resolveTop(rootNamesList, key) {
  const names = AGENT_FOLDERS[key];
  if (!names) throw new Error(`Unknown agent folder ${key}.`);
  const exact = new Set(), folded = new Map();
  for (const name of rootNamesList || []) {
    if (typeof name !== "string" || !name) continue;
    exact.add(name);
    if (!folded.has(lower(name))) folded.set(lower(name), name);
  }
  return names.find(n => exact.has(n)) || names.map(n => folded.get(lower(n))).find(Boolean) || names[0];
}

function rootNames(app) {
  const children = app?.vault?.getRoot?.()?.children;
  return Array.isArray(children) ? children.map(c => c?.name).filter(n => typeof n === "string") : [];
}

const teamConfigPath = (rootNamesList, file) => `${resolveTop(rootNamesList, "tools")}/${TEAM_CONFIG}/${file}`;

function managedVaultMarkers(app) {
  const names = rootNames(app);
  const roots = key => [...new Set([...AGENT_FOLDERS[key], ...names.filter(n => agentFolderOf(n) === key)])];
  return [
    ...roots("tools").flatMap(root => ["access", "sync", "protection"].map(name => `${root}/${TEAM_CONFIG}/${name}.json`)),
    ...roots("store").flatMap(root => [`${root}/store.json`, `${root}/team/team.json`]),
    "Agent/collaboration/team.json",
  ];
}

const AGENT_KEYS = new Map();
for (const [key, names] of Object.entries(AGENT_FOLDERS)) {
  for (const name of names) if (!AGENT_KEYS.has(lower(name))) AGENT_KEYS.set(lower(name), key);
}

const agentFolderOf = path => AGENT_KEYS.get(lower(String(path || "").split("/")[0])) ?? null;

function within(path, folder) {
  if (typeof path !== "string" || typeof folder !== "string" || !folder) return false;
  const [pathTop, ...pathRest] = path.split("/"), [folderTop, ...folderRest] = folder.split("/");
  if (lower(pathTop) !== lower(folderTop)) return false;
  const rest = pathRest.join("/"), wanted = folderRest.join("/");
  return !wanted || rest === wanted || rest.startsWith(`${wanted}/`);
}

function isNeverMappedPath(path) {
  const parts = String(path ?? "").split("/").filter(Boolean);
  return Boolean(parts.length) && (parts.some(p => p.startsWith(".")) || ROOT_FOLDERS_NEVER_MAPPED.some(n => lower(n) === lower(parts[0])));
}

function spellAs(path, rootNamesList) {
  const key = agentFolderOf(path);
  if (!key) return path;
  const segments = String(path).split("/");
  segments[0] = resolveTop(rootNamesList, key);
  return segments.join("/");
}

module.exports = {
  AGENT_FOLDERS, PRIVATE_FOLDER, TEAM_CONFIG, ROOT_FOLDERS_NEVER_MAPPED, isNeverMappedPath,
  resolveTop, rootNames, teamConfigPath, managedVaultMarkers, agentFolderOf, within, spellAs,
};
