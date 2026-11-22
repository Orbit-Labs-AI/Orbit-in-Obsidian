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
const ATTACHMENT_INBOX = Object.freeze(["Inbox", "inbox"]);
const PRIVATE_ROOT_FOLDER = "私有";
const ROOT_FOLDERS_NEVER_MAPPED = Object.freeze([...AGENT_FOLDERS.archive, PRIVATE_ROOT_FOLDER]);

const lower = value => String(value).toLowerCase();
const firstSegment = path => String(path || "").split("/")[0];

function namesOf(key) {
  const names = AGENT_FOLDERS[key];
  if (!names) throw new Error(`Unknown agent folder ${key}.`);
  return names;
}

function resolveTop(rootNamesList, key) {
  const names = namesOf(key);
  const exact = new Set();
  const folded = new Map();
  for (const name of rootNamesList || []) {
    if (typeof name !== "string" || !name) continue;
    exact.add(name);
    if (!folded.has(lower(name))) folded.set(lower(name), name);
  }
  for (const name of names) {
    if (exact.has(name)) return name;
  }
  for (const name of names) {
    if (folded.has(lower(name))) return folded.get(lower(name));
  }
  return names[0];
}

function rootNames(app) {
  const children = app?.vault?.getRoot?.()?.children;
  return Array.isArray(children) ? children.map(child => child?.name).filter(name => typeof name === "string") : [];
}

function teamConfigFolder(rootNamesList) { return `${resolveTop(rootNamesList, "tools")}/${TEAM_CONFIG}`; }
function teamConfigPath(rootNamesList, file) { return `${teamConfigFolder(rootNamesList)}/${file}`; }
function attachmentInbox(rootNamesList) {
  const top = resolveTop(rootNamesList, "attachments");
  return `${top}/${top === "attachments" ? ATTACHMENT_INBOX[1] : ATTACHMENT_INBOX[0]}`;
}

const AGENT_KEYS = new Map();
for (const [key, names] of Object.entries(AGENT_FOLDERS)) {
  for (const name of names) {
    if (!AGENT_KEYS.has(lower(name))) AGENT_KEYS.set(lower(name), key);
  }
}

function agentFolderOf(path) {
  const top = lower(firstSegment(path));
  if (!top) return null;
  return AGENT_KEYS.get(top) ?? null;
}

function within(path, folder) {
  if (typeof path !== "string" || typeof folder !== "string" || !folder) return false;
  const [pathTop, ...pathRest] = path.split("/");
  const [folderTop, ...folderRest] = folder.split("/");
  if (lower(pathTop) !== lower(folderTop)) return false;
  const rest = pathRest.join("/");
  const wanted = folderRest.join("/");
  return !wanted || rest === wanted || rest.startsWith(`${wanted}/`);
}

function isNeverMappedPath(path) {
  const parts = String(path ?? "").split("/").filter(Boolean);
  if (!parts.length) return false;
  return parts.some(part => part.startsWith(".")) || ROOT_FOLDERS_NEVER_MAPPED.some(name => lower(name) === lower(parts[0]));
}

function spellAs(path, rootNamesList) {
  const key = agentFolderOf(path);
  if (!key) return path;
  const segments = String(path).split("/");
  segments[0] = resolveTop(rootNamesList, key);
  return segments.join("/");
}

module.exports = {
  AGENT_FOLDERS,
  TEAM_CONFIG,
  ATTACHMENT_INBOX,
  PRIVATE_ROOT_FOLDER,
  ROOT_FOLDERS_NEVER_MAPPED,
  isNeverMappedPath,
  resolveTop,
  rootNames,
  teamConfigFolder,
  teamConfigPath,
  attachmentInbox,
  agentFolderOf,
  within,
  spellAs,
};
