"use strict";
const { agentFolderOf } = require("../../orbit-core/collab/vault-paths");
const { t } = require("../../orbit-core/runtime/i18n");

const SCHEMA = 1;
const FILE = "projects.json";
const MAX_PROJECTS = 50;
const MAX_BYTES = 16 * 1024;
const ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const REPO = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/;
const UNSAFE = /[\\:*?"<>|#^[\]\u0000-\u001f\u007f]/;

const plain = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const byteLength = text => new TextEncoder().encode(text).length;

function safeFolder(folder) {
  if (typeof folder !== "string" || !folder || folder.length > 512 || folder !== folder.trim() || UNSAFE.test(folder)) return false;
  const parts = folder.split("/");
  if (parts.some(part => !part || part !== part.trim() || part.startsWith("."))) return false;
  return !["archive", "store"].includes(agentFolderOf(folder));
}
function safeDocs(docs) {
  if (typeof docs !== "string" || !docs || docs.length > 200 || UNSAFE.test(docs)) return false;
  return docs.split("/").every(part => part && part === part.trim() && !part.startsWith("."));
}
function projectFrom(id, value) {
  if (!ID.test(id)) return new Error(t("Project id \"{id}\" must be 1 to 40 lowercase letters, digits and hyphens.", { id: String(id).slice(0, 60) }));
  if (!plain(value)) return new Error(t("Project {id} must be an object.", { id }));
  const name = typeof value.name === "string" ? value.name.trim() : "";
  if (!name || name.length > 60) return new Error(t("Project {id} needs a name of 1 to 60 characters.", { id }));
  if (!safeFolder(value.folder)) return new Error(t("Project {id} needs a vault folder outside Archive, hidden folders and the collaboration store.", { id }));
  if (typeof value.repo !== "string" || !REPO.test(value.repo) || /\/\.{1,2}$/.test(value.repo)) return new Error(t("Project {id} needs a repository as owner/name.", { id }));
  if (value.docs !== undefined && !safeDocs(value.docs)) return new Error(t("Project {id} has an invalid repository folder for published pages.", { id }));
  return { name, folder: value.folder, repo: value.repo, ...(value.docs !== undefined ? { docs: value.docs } : {}) };
}
function validate(value) {
  if (!plain(value) || value.schema !== SCHEMA || !plain(value.projects)) throw new Error(t("The projects file needs schema 1 and a projects object."));
  const ids = Object.keys(value.projects);
  if (ids.length > MAX_PROJECTS) throw new Error(t("At most {count} projects can be bound.", { count: MAX_PROJECTS }));
  const projects = {};
  for (const id of ids.sort()) {
    const project = projectFrom(id, value.projects[id]);
    if (project instanceof Error) throw project;
    projects[id] = project;
  }
  const folders = Object.values(projects).map(project => project.folder);
  if (new Set(folders).size !== folders.length) throw new Error(t("Two projects bind the same folder."));
  if (byteLength(serialize({ projects }, false)) > MAX_BYTES) throw new Error(t("The projects file is larger than 16 KiB."));
  return { schema: SCHEMA, projects };
}
function serialize(value, check = true) {
  const projects = check ? validate({ schema: SCHEMA, projects: value?.projects }).projects : value.projects;
  const sorted = {};
  for (const id of Object.keys(projects).sort()) sorted[id] = projects[id];
  return JSON.stringify({ schema: SCHEMA, projects: sorted }, null, 2) + "\n";
}
function parse(text) {
  if (text === null || text === undefined) return { projects: {}, problem: null };
  try {
    if (typeof text !== "string" || byteLength(text) > MAX_BYTES) throw new Error(t("The projects file is larger than 16 KiB."));
    return { projects: validate(JSON.parse(text)).projects, problem: null };
  } catch (error) {
    return { projects: {}, problem: error instanceof SyntaxError ? t("The projects file is not valid JSON.") : error.message };
  }
}
const compiledProjects = new WeakMap();

function compileProjects(projects) {
  let compiled = compiledProjects.get(projects);
  if (compiled) return compiled;
  const byRoot = new Map();
  const entries = [];
  for (const [id, project] of Object.entries(projects)) {
    if (!project || typeof project.folder !== "string" || !project.folder) continue;
    const folder = project.folder;
    const slash = folder.indexOf("/");
    const root = slash === -1 ? folder : folder.slice(0, slash);
    const item = { folder, prefix: `${folder}/`, len: folder.length, result: { id, ...project } };
    entries.push(item);
    let bucket = byRoot.get(root);
    if (!bucket) byRoot.set(root, (bucket = []));
    bucket.push(item);
  }
  for (const bucket of byRoot.values()) bucket.sort((a, b) => b.len - a.len);
  entries.sort((a, b) => b.len - a.len);
  compiled = { byRoot, entries };
  compiledProjects.set(projects, compiled);
  return compiled;
}

function normalizeRepoInput(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  try {
    if (/^https?:\/\//i.test(raw)) {
      const parsed = new URL(raw);
      const parts = parsed.pathname.split("/").filter(Boolean);
      if (parts.length >= 2) return `${parts[0]}/${parts[1].replace(/\.git$/i, "")}`;
    }
  } catch {}
  return raw.replace(/^\/+|\/+$/g, "").replace(/\.git$/i, "");
}

function suggestId(source, existingProjects = {}, fallbackRepo = "") {
  const candidates = [
    String(source || "").split("/").filter(Boolean).pop() || "",
    String(fallbackRepo || "").split("/").filter(Boolean).pop() || "",
    String(source || ""),
  ];
  let base = "";
  for (const raw of candidates) {
    const slug = raw
      .normalize("NFKD")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 36)
      .replace(/-+$/, "");
    if (slug && ID.test(slug)) { base = slug; break; }
  }
  if (!base) base = "project";
  if (!plain(existingProjects) || !Object.hasOwn(existingProjects, base)) return base;
  for (let n = 2; n <= MAX_PROJECTS + 2; n++) {
    const next = `${base.slice(0, 40 - String(n).length - 1)}-${n}`;
    if (ID.test(next) && !Object.hasOwn(existingProjects, next)) return next;
  }
  return base;
}

function projectOf(projects, path) {
  if (typeof path !== "string" || !path || !plain(projects)) return null;
  const slash = path.indexOf("/");
  const root = slash === -1 ? path : path.slice(0, slash);
  const bucket = compileProjects(projects).byRoot.get(root);
  if (!bucket) return null;
  for (let i = 0; i < bucket.length; i++) {
    const entry = bucket[i];
    if (path === entry.folder || path.startsWith(entry.prefix)) return entry.result;
  }
  return null;
}
function renameFolder(projects, from, to) {
  if (typeof from !== "string" || typeof to !== "string" || !from || !to || from === to) return null;
  let changed = false;
  const next = {};
  for (const [id, project] of Object.entries(projects || {})) {
    const inside = project.folder === from || project.folder.startsWith(`${from}/`);
    next[id] = inside ? { ...project, folder: to + project.folder.slice(from.length) } : project;
    changed ||= inside;
  }
  return changed ? next : null;
}

module.exports = { SCHEMA, FILE, MAX_PROJECTS, MAX_BYTES, safeFolder, normalizeRepoInput, suggestId, validate, serialize, parse, projectOf, renameFolder };
