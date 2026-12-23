"use strict";
const { place, ensureFolder, inStore } = require("../../../core/store-layout");
const { newId } = require("../../../core/constants");
const { t } = require("../../../../orbit-core/runtime/i18n");
const { readRecord } = require("../../../../orbit-core/runtime/record-file");
const { requestRefusal } = require("../../../../orbit-core/runtime/request-errors");
const { fileText } = require("../../../../orbit-core/storage/absent");
const { atomicWriteFile, hiddenPath } = require("../../../../orbit-core/storage/vault-paths");
const { REPO_RE, repoKey } = require("../../../../orbit-core/projects/entities");

const SCHEMA = 1, SAVE_ROUNDS = 5;
const isPlain = v => Boolean(v && typeof v === "object" && !Array.isArray(v));
const normalizeFolder = p => String(p || "").replace(/\\/g, "/").replace(/\/+/g, "/").replace(/^\/+|\/+$/g, "");
const pathKey = p => normalizeFolder(p).normalize("NFC").toLowerCase().normalize("NFC");
const within = (key, base) => key === base || key.startsWith(`${base}/`);
const normalizeRepo = raw => {
  const s = String(raw || "").trim().replace(/^https?:\/\/(?:www\.)?github\.com\//i, "").replace(/\.git$/i, "").replace(/^\/+|\/+$/g, "");
  return REPO_RE.test(s) && !/\/\.{1,2}$/.test(s) ? s : "";
};
const textOr = (value, fallback) => (typeof value === "string" && value.trim() ? value.trim() : fallback);
function normalizeProject(raw) {
  const repo = normalizeRepo(raw?.repo);
  if (!repo) return null;
  return {
    id: textOr(raw.id, repo), name: textOr(raw.name, repo.split("/")[1]), repo, folder: normalizeFolder(raw.folder),
    branch: textOr(raw.branch, "main"), host: textOr(raw.host, "github.com").toLowerCase(), isDefault: Boolean(raw.isDefault),
  };
}
function matchProjectWithTier(projects, vaultPath) {
  const list = Array.isArray(projects) ? projects : [], key = pathKey(vaultPath);
  if (key) {
    const bound = list.filter(p => p.folder).map(project => ({ project, key: pathKey(project.folder) }));
    const exact = bound.find(b => b.key === key);
    if (exact) return { project: exact.project, tier: 1 };
    let best = null;
    for (const b of bound) if (within(key, b.key) && (!best || b.key.length > best.key.length)) best = b;
    if (best) return { project: best.project, tier: 2 };
  }
  const root = list.find(p => p.folder === "");
  if (root) return { project: root, tier: 3 };
  const fallback = list.find(p => p.isDefault);
  return fallback ? { project: fallback, tier: 4 } : { project: null, tier: 0 };
}
const matchProject = (projects, vaultPath) => matchProjectWithTier(projects, vaultPath).project;

function movedPath(path, from, to) {
  if (!path || !within(pathKey(path), pathKey(from))) return "";
  return [normalizeFolder(to), ...path.split("/").slice(normalizeFolder(from).split("/").length)].join("/");
}

const rowsOf = value => {
  if (Array.isArray(value)) return value;
  return isPlain(value) && !(value.schema > SCHEMA) && Array.isArray(value.projects) ? value.projects : null;
};

async function readBindings(vault) {
  const path = place("projects");
  let text = null;
  const found = await readRecord({ read: async file => (text = await fileText(vault.adapter, file)) }, path, rowsOf);
  if (found.unreadable) {
    throw requestRefusal(t("{path} cannot be read, so the connected folders stay as they are. Repair the file, then try again.", { path }), "NOT_READY");
  }
  const rows = found.value || [];
  return { text, projects: rows.map(normalizeProject).filter(Boolean), rest: rows.filter(row => !normalizeProject(row)) };
}
const loadBindings = async vault => (await readBindings(vault)).projects;

async function changeBindings(vault, change) {
  const path = place("projects"), { adapter } = vault;
  await ensureFolder(vault, place("root"));
  for (let round = 0; round < SAVE_ROUNDS; round++) {
    const { text, projects, rest } = await readBindings(vault);
    const next = change(projects).map(normalizeProject).filter(Boolean);
    const written = `${JSON.stringify({ schema: SCHEMA, projects: [...next, ...rest] }, null, 2)}\n`;
    if (written === text) return next;
    const current = async () => await fileText(adapter, path) === text;
    if (await atomicWriteFile(adapter, path, written, { current }) !== false) return next;
  }
  throw requestRefusal(t("{path} is being changed by another program, so nothing was saved. Try again in a moment.", { path }), "CONFLICT");
}

function checkedFolder(vault, folder) {
  const wanted = String(folder ?? "").split(/[\\/]/).map(part => part.trim()).filter(Boolean).join("/");
  if (!wanted) return "";
  const key = pathKey(wanted);
  const spelled = typeof vault.getAllLoadedFiles === "function"
    ? vault.getAllLoadedFiles().find(f => Array.isArray(f.children) && pathKey(f.path) === key)?.path : wanted;
  if (inStore(spelled || wanted) || hiddenPath(wanted)) throw requestRefusal(t("Choose a folder with notes of yours, not one that Orbit or Obsidian keeps for itself."), "INVALID_ARGUMENT");
  if (!spelled) throw requestRefusal(t("There is no folder {path} in this vault.", { path: wanted }), "NOT_FOUND");
  return spelled;
}

function publicationFrom(raw, id) {
  const repo = isPlain(raw) && !(raw.schema > SCHEMA) ? normalizeRepo(raw.repo) : "";
  if (!repo || typeof raw.path !== "string") return null;
  return {
    schema: SCHEMA, id, path: normalizeFolder(raw.path), repo, number: Number(raw.number) || 0, kind: raw.kind === "pr" ? "pr" : "issue",
    url: String(raw.url || ""), title: String(raw.title || ""), updatedAt: String(raw.updatedAt || ""),
  };
}
async function readPublications(vault) {
  const dir = place("publications"), { adapter } = vault, records = [], unreadable = [];
  if (!(await adapter.exists(dir))) return { records, unreadable };
  const files = (await adapter.list(dir)).files.filter(file => file.endsWith(".json"));
  await Promise.all(files.map(async file => {
    const id = file.slice(dir.length + 1, -".json".length);
    const found = await readRecord({ read: path => fileText(adapter, path) }, file, raw => publicationFrom(raw, id));
    if (found.value) records.push(found.value);
    else if (found.unreadable) unreadable.push(file);
  }));
  return { records: records.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)), unreadable };
}
async function savePublication(vault, { id = newId(), updatedAt = new Date().toISOString(), ...rest }) {
  const record = publicationFrom({ ...rest, updatedAt }, id);
  await ensureFolder(vault, place("publications"));
  await atomicWriteFile(vault.adapter, `${place("publications")}/${id}.json`, `${JSON.stringify(record, null, 2)}\n`);
  return record;
}
const snapshotPath = (pluginDir, key) => `${normalizeFolder(pluginDir || ".obsidian/plugins/orbit-projects")}/snapshots/${String(key
  || "cache").replace(/[^a-zA-Z0-9._-]+/g, "_")}.json`;
async function readSnapshot(adapter, pluginDir, key) {
  const p = snapshotPath(pluginDir, key);
  try { if (!adapter || (typeof adapter.exists === "function" && !(await adapter.exists(p)))) return null;
  return JSON.parse(await adapter.read(p));
  } catch {
    return null;
    }
}
async function writeSnapshot(adapter, pluginDir, key, data) {
  if (!adapter) return;
  const p = snapshotPath(pluginDir, key);
  try { if (typeof adapter.mkdir === "function") await adapter.mkdir(p.slice(0, p.lastIndexOf("/"))); } catch {}
  await adapter.write(p, JSON.stringify(data));
}
module.exports = {
  normalizeFolder, normalizeRepo, normalizeProject, pathKey, repoKey, movedPath, matchProjectWithTier, matchProject, checkedFolder,
  loadBindings, changeBindings, readPublications, savePublication, snapshotPath, readSnapshot, writeSnapshot,
};
