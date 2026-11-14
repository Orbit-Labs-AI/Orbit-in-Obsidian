"use strict";
// The team's project bindings: <Tools>/obsidian/projects.json (Orbit Projects 0.0.1, schema 1). A project id names a vault
// folder and the GitHub repository it tracks:
//
//   { "schema": 1, "projects": { "orbit": { "name": "Orbit", "folder": "产品与研发/Orbit", "repo": "Orbit-Labs-AI/Orbit" } } }
//
// `docs` (optional) is the repository folder for published pages; without it a page goes to docs/human/zh-CN/ or
// docs/human/en-US/ by the language of its text, as the team's repositories keep pages for people (publish.js).
// The projects are an object keyed by id, so two maintainers' edits merge key by key. Only maintainers write the file
// (through the plugin, in the canonical text of serialize()), and Orbit Sync protects <Tools>/ on members' devices. A
// file that breaks any rule binds nothing: parse() reports one problem and an empty set, never a partial one.
// Pure: no Obsidian imports, so the agent bridge and Node checks use the same rules.
const { agentFolderOf } = require("../../orbit-core/collab/vault-paths");
const { t } = require("../../orbit-core/runtime/i18n");

const SCHEMA = 1;
const FILE = "projects.json";
const MAX_PROJECTS = 50;
const MAX_BYTES = 16 * 1024;
const ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
// GitHub's own limits: an owner is 1–39 letters, digits and single hyphens; a repository name is letters, digits, ".", "-" and "_".
const REPO = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/;
const UNSAFE = /[\\:*?"<>|#^[\]\u0000-\u001f\u007f]/;

const plain = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const byteLength = text => new TextEncoder().encode(text).length;

// A vault folder a project may bind: relative, no trailing slash, no empty, dot or hidden segment, and never inside
// Archive/ or the collaboration store (whatever spelling the vault uses for them).
function safeFolder(folder) {
  if (typeof folder !== "string" || !folder || folder.length > 512 || folder !== folder.trim() || UNSAFE.test(folder)) return false;
  const parts = folder.split("/");
  if (parts.some(part => !part || part !== part.trim() || part.startsWith("."))) return false;
  return !["archive", "store"].includes(agentFolderOf(folder));
}
// A repository folder for published pages ("docs", "docs/human"): relative segments without dots at their start.
function safeDocs(docs) {
  if (typeof docs !== "string" || !docs || docs.length > 200 || UNSAFE.test(docs)) return false;
  return docs.split("/").every(part => part && part === part.trim() && !part.startsWith("."));
}
// One project, or an Error naming what is wrong with it. Unknown fields are dropped.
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
// The projects of a file value ({ schema, projects }), checked in full. Throws the first problem.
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
// The file's canonical text: two-space JSON with sorted project ids and a final newline. `check` validates first.
function serialize(value, check = true) {
  const projects = check ? validate({ schema: SCHEMA, projects: value?.projects }).projects : value.projects;
  const sorted = {};
  for (const id of Object.keys(projects).sort()) sorted[id] = projects[id];
  return JSON.stringify({ schema: SCHEMA, projects: sorted }, null, 2) + "\n";
}
// { projects, problem }: the bindings of a file's text. A missing file (null) binds nothing without a problem.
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

// Normalizes a repository input ("owner/name" or a pasted "https://github.com/owner/name.git" URL) into "owner/name".
function normalizeRepoInput(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  try {
    if (/^https?:\/\//i.test(raw)) {
      const parsed = new URL(raw);
      const parts = parsed.pathname.split("/").filter(Boolean);
      if (parts.length >= 2) return `${parts[0]}/${parts[1].replace(/\.git$/i, "")}`;
    }
  } catch { /* Fall back to plain owner/name trimming. */ }
  return raw.replace(/^\/+|\/+$/g, "").replace(/\.git$/i, "");
}

// Suggests a valid project id (1-40 lowercase ASCII letters, digits, hyphens) from a folder path, repo or display name.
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

// The project whose folder is the longest whole-segment prefix of `path`: { id, name, folder, repo, docs? } or null.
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
// The projects after a vault folder moved from `from` to `to`, or null when no binding names that folder or one inside it.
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
