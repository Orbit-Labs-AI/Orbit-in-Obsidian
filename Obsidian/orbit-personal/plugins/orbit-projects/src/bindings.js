"use strict";
const { place, ensureFolder } = require("../../../core/store-layout");
const { newId } = require("../../../core/constants");
const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const normalizeFolder = p => String(p || "").replace(/\\/g, "/").replace(/\/+/g, "/").replace(/^\/+|\/+$/g, "");
const normalizeRepo = raw => {
  const s = String(raw || "").trim().replace(/^https?:\/\/(?:www\.)?github\.com\//i, "").replace(/\.git$/i, "").replace(/^\/+|\/+$/g, "");
  return REPO_RE.test(s) ? s : "";
  };
function normalizeProject(raw) {
  if (!raw || typeof raw !== "object") return null;
  const repo = normalizeRepo(raw.repo); if (!repo) return null;
  return { id: typeof raw.id === "string" && raw.id.trim() ? raw.id.trim() : repo, name: typeof raw.name === "string" && raw.name.trim()
    ? raw.name.trim() : repo.split("/")[1], repo, folder: normalizeFolder(raw.folder), branch: typeof raw.branch === "string" && raw.branch.trim()
    ? raw.branch.trim() : "main", host: typeof raw.host === "string" && raw.host.trim() ? raw.host.trim().toLowerCase() : "github.com",
    isDefault: Boolean(raw.isDefault) };
}
function matchProjectWithTier(projects, vaultPath) {
  const list = Array.isArray(projects) ? projects : [], norm = normalizeFolder(vaultPath);
  if (norm) {
    const exact = list.find(p => p.folder && p.folder === norm); if (exact) return { project: exact, tier: 1 };
    let best = null;
    for (const p of list) if (p.folder && norm.startsWith(`${p.folder}/`) && (!best || p.folder.length > best.folder.length)) best = p;
    if (best) return { project: best, tier: 2 };
  }
  const root = list.find(p => p.folder === ""); if (root) return { project: root, tier: 3 };
  const fb = list.find(p => p.isDefault); return fb ? { project: fb, tier: 4 } : { project: null, tier: 0 };
}
const matchProject = (projects, vaultPath) => matchProjectWithTier(projects, vaultPath).project;
async function loadBindings(vault) {
  const file = place("projects"), adapter = vault?.adapter; if (!adapter) return [];
  try {
    if (typeof adapter.exists === "function" && !(await adapter.exists(file))) return [];
    const parsed = JSON.parse(await adapter.read(file));
    return (Array.isArray(parsed) ? parsed : Array.isArray(parsed?.projects) ? parsed.projects : []).map(normalizeProject).filter(Boolean);
  } catch { return []; }
}
async function saveBindings(vault, projects) {
  const file = place("projects"), clean = (Array.isArray(projects) ? projects : []).map(normalizeProject).filter(Boolean);
  const parent = file.includes("/") ? file.slice(0, file.lastIndexOf("/")) : "";
  if (parent) await ensureFolder(vault, parent);
  await vault.adapter.write(file, `${JSON.stringify({ schema: 1, projects: clean }, null, 2)}\n`);
  return clean;
}
async function loadPublications(vault) {
  const dir = place("publications"), adapter = vault?.adapter; if (!adapter) return [];
  try {
    if (typeof adapter.exists === "function" && !(await adapter.exists(dir))) return [];
    const listed = await adapter.list(dir), out = [];
    for (const file of (listed?.files || []).filter(f => f.endsWith(".json")).sort()) {
      try { const rec = JSON.parse(await adapter.read(file)); if (rec && typeof rec.path === "string" && rec.repo) out.push(rec); } catch {}
    }
    return out.sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
  } catch { return []; }
}
async function savePublication(vault, record) {
  const dir = place("publications"), id = record?.id || newId();
  const clean = {
    schema: 1, id, path: normalizeFolder(record.path), repo: normalizeRepo(record.repo), number: Number(record.number) || 0,
      kind: record.kind === "pr" ? "pr" : "issue", url: String(record.url || ""), title: String(record.title || ""), updatedAt: record.updatedAt
      || new Date().toISOString() };
  await ensureFolder(vault, dir);
  await vault.adapter.write(`${dir}/${id}.json`, `${JSON.stringify(clean, null, 2)}\n`);
  return clean;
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
  normalizeFolder, normalizeRepo, normalizeProject, matchProjectWithTier, matchProject, loadBindings, saveBindings, loadPublications, savePublication,
    snapshotPath, readSnapshot, writeSnapshot };
