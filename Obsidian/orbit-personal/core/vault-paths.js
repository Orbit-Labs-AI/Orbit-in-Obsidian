"use strict";
// The agent folders of a team vault and the names they had before (Orbit Collab 0.1.0, TeamHub's restructure of
// 2026-11-09). TeamHub capitalizes its agent folders like Archive: memory/ became Memory/, guides/ and materials/ became
// Guides/, tools/ became Tools/, and so on. Members update at different times, and on macOS and Windows a renamed folder
// can keep its old spelling on a device whose copy still holds an untracked file in it (Git writes the new files into the
// folder that is already there). So code never assumes one spelling: it asks the vault which folder exists and compares the
// first segment of a path without regard to case.
//
// Pure helpers with no Obsidian imports: plugins pass the names of the vault root's children (`rootNames(app)`), Node tools
// (Orbit Sync's engine, the agent bridge, tests) pass `fs.readdirSync(vaultRoot)`.

// Every agent folder by key: the current name first, then earlier names that a vault may still use, newest first.
const AGENT_FOLDERS = Object.freeze({
  archive: Object.freeze(["Archive"]),
  attachments: Object.freeze(["Attachments", "attachments"]),
  store: Object.freeze(["Collaboration", "collaboration"]),
  guides: Object.freeze(["Guides", "guides", "materials"]),
  memory: Object.freeze(["Memory", "memory"]),
  templates: Object.freeze(["Templates", "templates"]),
  tools: Object.freeze(["Tools", "tools"]),
});
// Folders inside an agent folder that code addresses. They keep lowercase technical names in every layout.
const TEAM_CONFIG = "obsidian"; // <tools>/obsidian: shared plugin settings, team layout, sync.json
const ATTACHMENT_INBOX = Object.freeze(["Inbox", "inbox"]); // <attachments>/Inbox: files dropped into notes wait here

const lower = value => String(value).toLowerCase();
const firstSegment = path => String(path || "").split("/")[0];

function namesOf(key) {
  const names = AGENT_FOLDERS[key];
  if (!names) throw new Error(`Unknown agent folder ${key}.`);
  return names;
}
// The spelling this vault uses for an agent folder: the child of the vault root whose name matches one of the folder's
// names without regard to case (the current name wins over an earlier one), else the current name.
function resolveTop(rootNames, key) {
  const names = namesOf(key), present = new Map();
  for (const name of rootNames || []) if (typeof name === "string" && !present.has(lower(name))) present.set(lower(name), name);
  for (const name of names) if (present.has(lower(name))) return present.get(lower(name));
  return names[0];
}
// The names of the vault root's children in an Obsidian app (folders and files), without touching the disk.
function rootNames(app) {
  const children = app?.vault?.getRoot?.()?.children;
  return Array.isArray(children) ? children.map(child => child?.name).filter(name => typeof name === "string") : [];
}
// <tools>/obsidian as this vault spells it.
function teamConfigFolder(rootNamesList) { return `${resolveTop(rootNamesList, "tools")}/${TEAM_CONFIG}`; }
// A file in <tools>/obsidian, for example teamConfigPath(names, "sync.json").
function teamConfigPath(rootNamesList, file) { return `${teamConfigFolder(rootNamesList)}/${file}`; }
// <attachments>/Inbox as this vault spells it (the inbox keeps the spelling of its parent's generation).
function attachmentInbox(rootNamesList) {
  const top = resolveTop(rootNamesList, "attachments");
  return `${top}/${top === "attachments" ? ATTACHMENT_INBOX[1] : ATTACHMENT_INBOX[0]}`;
}
// Which agent folder a path is in (its key), or null. Compares the first segment without regard to case.
// Scope checks ask this for every excluded folder of every path, so the names are looked up in one map.
const AGENT_KEYS = new Map();
for (const [key, names] of Object.entries(AGENT_FOLDERS)) for (const name of names) if (!AGENT_KEYS.has(lower(name))) AGENT_KEYS.set(lower(name), key);
function agentFolderOf(path) {
  const top = lower(firstSegment(path));
  if (!top) return null;
  return AGENT_KEYS.get(top) ?? null;
}
// Whether `path` is `folder` or inside it, with the first segment compared without regard to case and the rest exactly.
function within(path, folder) {
  if (typeof path !== "string" || typeof folder !== "string" || !folder) return false;
  const [pathTop, ...pathRest] = path.split("/"), [folderTop, ...folderRest] = folder.split("/");
  if (lower(pathTop) !== lower(folderTop)) return false;
  const rest = pathRest.join("/"), wanted = folderRest.join("/");
  return !wanted || rest === wanted || rest.startsWith(`${wanted}/`);
}
// The same path with its first segment spelled as the vault spells that agent folder (for vault lookups by exact path).
function spellAs(path, rootNamesList) {
  const key = agentFolderOf(path);
  if (!key) return path;
  const segments = String(path).split("/");
  segments[0] = resolveTop(rootNamesList, key);
  return segments.join("/");
}

module.exports = {
  AGENT_FOLDERS, TEAM_CONFIG, ATTACHMENT_INBOX,
  resolveTop, rootNames, teamConfigFolder, teamConfigPath, attachmentInbox, agentFolderOf, within, spellAs,
};
