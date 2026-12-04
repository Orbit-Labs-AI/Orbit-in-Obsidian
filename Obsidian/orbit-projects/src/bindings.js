"use strict";
const { agentFolderOf } = require("../../orbit-core/collab/vault-paths");
const { t } = require("../../orbit-core/runtime/i18n");

const SCHEMA = 1, FILE = "projects.json", MAX_PROJECTS = 50, MAX_BYTES = 16 * 1024;
const ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const REPO = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/;
const UNSAFE = /[\\:*?"<>|#^[\]\u0000-\u001f\u007f]/;
const FORBIDDEN = new Set(["archive", "store", "private"]);
const plain = v => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const byteLen = s => new TextEncoder().encode(s).length;

const safeFolder = f => typeof f === "string" && Boolean(f) && f.length <= 512 && f === f.trim() && !UNSAFE.test(f) && f.split("/").every(p => p && p === p.trim() && !p.startsWith(".")) && !FORBIDDEN.has(agentFolderOf(f));
const safeDocs = d => typeof d === "string" && Boolean(d) && d.length <= 200 && !UNSAFE.test(d) && d.split("/").every(p => p && p === p.trim() && !p.startsWith("."));

function validate(value) {
  if (!plain(value) || value.schema !== SCHEMA || !plain(value.projects)) throw new Error(t("The projects file needs schema 1 and a projects object."));
  const ids = Object.keys(value.projects);
  if (ids.length > MAX_PROJECTS) throw new Error(t("At most {count} projects can be bound.", { count: MAX_PROJECTS }));
  const projects = {}, seen = new Set();
  for (const id of ids.sort()) {
    const v = value.projects[id];
    if (!ID.test(id)) throw new Error(t("Project id \"{id}\" must be 1 to 40 lowercase letters, digits and hyphens.", { id: String(id).slice(0, 60) }));
    if (!plain(v)) throw new Error(t("Project {id} must be an object.", { id }));
    const name = typeof v.name === "string" ? v.name.trim() : "";
    if (!name || name.length > 60) throw new Error(t("Project {id} needs a name of 1 to 60 characters.", { id }));
    if (!safeFolder(v.folder)) throw new Error(t("Project {id} needs a vault folder outside Archive, hidden folders and the collaboration store.", { id }));
    if (typeof v.repo !== "string" || !REPO.test(v.repo) || /\/\.{1,2}$/.test(v.repo)) throw new Error(t("Project {id} needs a repository as owner/name.", { id }));
    if (v.docs !== undefined && !safeDocs(v.docs)) throw new Error(t("Project {id} has an invalid repository folder for published pages.", { id }));
    const low = v.folder.toLowerCase();
    if (seen.has(low)) throw new Error(t("Two projects bind the same folder."));
    seen.add(low);
    projects[id] = { name, folder: v.folder, repo: v.repo, ...(v.docs !== undefined ? { docs: v.docs } : {}) };
  }
  if (byteLen(serialize({ projects }, false)) > MAX_BYTES) throw new Error(t("The projects file is larger than 16 KiB."));
  return { schema: SCHEMA, projects };
}

function serialize(value, check = true) {
  const projects = check ? validate({ schema: SCHEMA, projects: value?.projects }).projects : value.projects;
  return `${JSON.stringify({ schema: SCHEMA, projects: Object.fromEntries(Object.keys(projects).sort().map(id => [id, projects[id]])) }, null, 2)}\n`;
}

function parse(text) {
  if (text === null || text === undefined) return { projects: {}, problem: null };
  try {
    if (typeof text !== "string" || byteLen(text) > MAX_BYTES) throw new Error(t("The projects file is larger than 16 KiB."));
    return { projects: validate(JSON.parse(text)).projects, problem: null };
  } catch (e) { return { projects: {}, problem: e instanceof SyntaxError ? t("The projects file is not valid JSON.") : e.message }; }
}

const compiled = new WeakMap();
function projectOf(projects, vaultPath) {
  if (typeof vaultPath !== "string" || !vaultPath || !plain(projects)) return null;
  let map = compiled.get(projects);
  if (!map) {
    map = new Map();
    for (const [id, p] of Object.entries(projects)) {
      if (typeof p?.folder !== "string" || !p.folder) continue;
      const low = p.folder.toLowerCase(), root = low.split("/")[0];
      (map.get(root) || (map.set(root, []), map.get(root))).push({ low, prefix: `${low}/`, len: low.length, res: { id, ...p } });
    }
    for (const b of map.values()) b.sort((a, b2) => b2.len - a.len);
    compiled.set(projects, map);
  }
  const low = vaultPath.toLowerCase(), bucket = map.get(low.split("/")[0]);
  return bucket?.find(e => low === e.low || low.startsWith(e.prefix))?.res || null;
}

function normalizeRepoInput(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  try { if (/^https?:\/\//i.test(raw)) { const p = new URL(raw).pathname.split("/").filter(Boolean); if (p.length >= 2) return `${p[0]}/${p[1].replace(/\.git$/i, "")}`; } } catch {}
  return raw.replace(/^\/+|\/+$/g, "").replace(/\.git$/i, "");
}

function suggestId(src, existing = {}, fbRepo = "") {
  let base = "project";
  for (const raw of [String(src || "").split("/").filter(Boolean).pop() || "", String(fbRepo || "").split("/").filter(Boolean).pop() || "", String(src || "")]) {
    const slug = raw.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 36).replace(/-+$/, "");
    if (slug && ID.test(slug)) { base = slug; break; }
  }
  if (!plain(existing) || !Object.hasOwn(existing, base)) return base;
  for (let n = 2; n <= MAX_PROJECTS + 2; n++) { const next = `${base.slice(0, 39 - String(n).length)}-${n}`; if (ID.test(next) && !Object.hasOwn(existing, next)) return next; }
  return base;
}

function renameFolder(projects, from, to) {
  if (typeof from !== "string" || typeof to !== "string" || !from || !to || from === to) return null;
  let changed = false;
  const next = {};
  for (const [id, p] of Object.entries(projects || {})) {
    const inside = p.folder === from || p.folder.startsWith(`${from}/`);
    next[id] = inside ? { ...p, folder: to + p.folder.slice(from.length) } : p;
    changed ||= inside;
  }
  return changed ? next : null;
}

const suggestBindings = (app, existing = {}) => {
  const { rootNames, resolveTop } = require("../../orbit-core/collab/vault-paths");
  const tools = resolveTop(rootNames(app), "tools");
  return require("../../orbit-core/projects/smart-bind").suggestBindings({ app, existing, workspaceFile: tools ? `${tools}/workspace.json` : "" });
};

module.exports = { SCHEMA, FILE, MAX_PROJECTS, MAX_BYTES, safeFolder, normalizeRepoInput, suggestId, validate, serialize, parse, projectOf, renameFolder, suggestBindings };
