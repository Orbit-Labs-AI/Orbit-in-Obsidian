"use strict";

const { agentFolderOf, isNeverMappedPath } = require("../../orbit-core/collab/vault-paths");
const { t } = require("../../orbit-core/runtime/i18n");
const memberError = text => require("../../orbit-core/runtime/error-text").memberError(text);

const SCHEMA = 1;
const FILE = "projects.json";
const MAX_PROJECTS = 50;
const MAX_BYTES = 16 * 1024;
const ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const REPO = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/;
const UNSAFE = /[\\:*?"<>|#^[\]\u0000-\u001f\u007f]/;
const FORBIDDEN = new Set(["archive", "store", "private"]);
const plain = v => Boolean(v && typeof v === "object" && !Array.isArray(v));
const byteLen = s => new TextEncoder().encode(s).length;
const folderKey = s => String(s || "").normalize("NFC").toLowerCase().normalize("NFC");
const sameProject = (a, b) => Boolean(a && b && ["name", "folder", "repo", "docs"].every(k => a[k] === b[k]));

const safeSegs = (s, max) => typeof s === "string" && Boolean(s) && s.length <= max && !UNSAFE.test(s)
  && s.split("/").every(p => p && p === p.trim() && !p.startsWith("."));
const safeFolder = f => safeSegs(f, 512) && !isNeverMappedPath(f) && f === f.trim() && !FORBIDDEN.has(agentFolderOf(f));

function validate(value) {
  if (!plain(value) || value.schema !== SCHEMA || !plain(value.projects)) {
    throw new Error(t("The projects file needs schema 1 and a projects object."));
  }
  const ids = Object.keys(value.projects);
  if (ids.length > MAX_PROJECTS) throw memberError(t("At most {count} projects can be bound.", { count: MAX_PROJECTS }));
  const projects = {};
  const seen = new Set();
  for (const id of ids.sort()) {
    const v = value.projects[id];
    if (!ID.test(id)) throw memberError(t("Project id \"{id}\" must be 1 to 40 lowercase letters, digits and hyphens.", { id: String(id).slice(0, 60) }));
    if (!plain(v)) throw memberError(t("Project {id} must be an object.", { id }));
    const name = typeof v.name === "string" ? v.name.trim() : "";
    if (!name || name.length > 60) throw memberError(t("Project {id} needs a name of 1 to 60 characters.", { id }));
    if (!safeFolder(v.folder)) throw memberError(t("Project {id} needs a vault folder outside Archive, hidden folders and the collaboration store.", { id }));
    if (typeof v.repo !== "string" || !REPO.test(v.repo) || /\/\.{1,2}$/.test(v.repo)) throw memberError(t("Project {id} needs a repository as owner/name.", { id }));
    if (v.docs !== undefined && !safeSegs(v.docs, 200)) throw memberError(t("Project {id} has an invalid repository folder for published pages.", { id }));
    const low = folderKey(v.folder);
    if (seen.has(low)) throw new Error(t("Two projects bind the same folder."));
    seen.add(low);
    projects[id] = { name, folder: v.folder, repo: v.repo, ...(v.docs !== undefined ? { docs: v.docs } : {}) };
  }
  if (byteLen(serialize({ projects }, false)) > MAX_BYTES) throw new Error(t("The projects file is larger than 16 KiB."));
  return { schema: SCHEMA, projects };
}

function serialize(value, check = true) {
  const projects = check ? validate({ schema: SCHEMA, projects: value?.projects }).projects : value.projects;
  const sorted = Object.fromEntries(Object.keys(projects).sort().map(id => [id, projects[id]]));
  return `${JSON.stringify({ schema: SCHEMA, projects: sorted }, null, 2)}\n`;
}

function parse(text) {
  if (text === null || text === undefined) return { projects: {}, problem: null };
  try {
    if (typeof text !== "string" || byteLen(text) > MAX_BYTES) throw new Error(t("The projects file is larger than 16 KiB."));
    return { projects: validate(JSON.parse(text)).projects, problem: null };
  } catch (e) {
    return { projects: {}, problem: e instanceof SyntaxError ? t("The projects file is not valid JSON.") : e.message };
  }
}

const compiled = new WeakMap();
function projectOf(projects, vaultPath) {
  if (typeof vaultPath !== "string" || !vaultPath || !plain(projects)) return null;
  let map = compiled.get(projects);
  if (!map) {
    map = new Map();
    for (const [id, p] of Object.entries(projects)) {
      if (typeof p?.folder !== "string" || !p.folder) continue;
      const low = folderKey(p.folder);
      const root = low.split("/")[0];
      const bucket = map.get(root) || [];
      bucket.push({ low, prefix: `${low}/`, len: low.length, res: { id, ...p } });
      map.set(root, bucket);
    }
    for (const b of map.values()) b.sort((a, b2) => b2.len - a.len);
    compiled.set(projects, map);
  }
  const clean = vaultPath.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  if (!clean) return null;
  const low = folderKey(clean);
  return map.get(low.split("/")[0])?.find(e => low === e.low || low.startsWith(e.prefix))?.res || null;
}

function normalizeRepoInput(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  try {
    if (/^https?:\/\//i.test(raw)) {
      const p = new URL(raw).pathname.split("/").filter(Boolean);
      if (p.length >= 2) return `${p[0]}/${p[1].replace(/\.git$/i, "")}`;
    }
  } catch {}
  return raw.replace(/^\/+|\/+$/g, "").replace(/\.git$/i, "");
}

function suggestId(src, existing = {}, fbRepo = "") {
  let base = "project";
  for (const raw of [String(src || "").split("/").filter(Boolean).pop() || "", String(fbRepo || "").split("/").filter(Boolean).pop() || "", String(src || "")]) {
    const slug = raw.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 36).replace(/-+$/, "");
    if (slug && ID.test(slug)) { base = slug; break; }
  }
  if (!plain(existing) || !Object.hasOwn(existing, base)) return base;
  for (let n = 2; n <= MAX_PROJECTS + 2; n++) {
    const next = `${base.slice(0, 39 - String(n).length)}-${n}`;
    if (ID.test(next) && !Object.hasOwn(existing, next)) return next;
  }
  return base;
}

function renameFolder(projects, from, to) {
  if (typeof from !== "string" || typeof to !== "string" || !from || !to) return null;
  const fromClean = from.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  const toClean = to.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  if (!fromClean || !toClean || fromClean === toClean) return null;
  const fromLow = folderKey(fromClean);
  const depth = fromClean.split("/").length;
  let changed = false;
  const next = {};
  for (const [id, p] of Object.entries(projects || {})) {
    const pLow = folderKey(p.folder);
    const inside = pLow === fromLow || pLow.startsWith(`${fromLow}/`);
    next[id] = inside ? { ...p, folder: [toClean, ...p.folder.split("/").slice(depth)].join("/") } : p;
    changed ||= inside;
  }
  return changed ? next : null;
}

function suggestBindings(app, existing = {}) {
  const { rootNames, resolveTop, AGENT_FOLDERS, ROOT_FOLDERS_NEVER_MAPPED } = require("../../orbit-core/collab/vault-paths");
  const tools = resolveTop(rootNames(app), "tools");
  const forbidden = [...AGENT_FOLDERS.store, ...AGENT_FOLDERS.tools, ...ROOT_FOLDERS_NEVER_MAPPED];
  return require("../../orbit-core/projects/smart-bind").suggestBindings({
    app,
    existing,
    forbidden,
    workspaceFile: tools ? `${tools}/workspace.json` : "",
  });
}

module.exports = {
  SCHEMA, FILE, MAX_PROJECTS, MAX_BYTES,
  folderKey, sameProject, safeFolder, normalizeRepoInput, suggestId, validate, serialize, parse, projectOf, renameFolder, suggestBindings,
};
