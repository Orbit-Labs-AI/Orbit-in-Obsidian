"use strict";

const { newId, isUuid } = require("../../orbit-core/runtime/ids");
const { validLogin } = require("../../orbit-core/runtime/login");
const { t } = require("../../orbit-core/runtime/i18n");
const storeLayout = () => require("../../orbit-core/collab/store-layout");

const PUBLICATION_SCHEMA = 1;
const PUBLICATION_KEYS = Object.freeze(["schema", "id", "at", "by", "page", "repo", "path", "hash", "pr"]);
const PUBLICATION_BYTES_MAX = 8192;
const REPO = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/;
const HASH = /^[0-9a-f]{12}$/;
const ISO = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/;
const UNSAFE = /[\\\x00-\x1f]/;
const PATH_MAX = 1024;

const markdownPath = value => typeof value === "string" && value.length > 0 && value.length <= PATH_MAX && /\.md$/i.test(value)
  && !UNSAFE.test(value) && value.split("/").every(part => part && part !== "." && part !== "..");

function validPublication(value, name = "") {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  if (Object.keys(value).length !== PUBLICATION_KEYS.length || !PUBLICATION_KEYS.every(key => Object.hasOwn(value, key))) return null;
  if (value.schema !== PUBLICATION_SCHEMA || !isUuid(value.id) || (name && name !== `${value.id}.json`)) return null;
  if (typeof value.at !== "string" || !ISO.test(value.at) || !Number.isFinite(Date.parse(value.at)) || !validLogin(value.by)) return null;
  if (!markdownPath(value.page) || typeof value.repo !== "string" || !REPO.test(value.repo) || !markdownPath(value.path)) return null;
  if (typeof value.hash !== "string" || !HASH.test(value.hash) || !Number.isSafeInteger(value.pr) || value.pr < 1) return null;
  return Object.freeze(Object.fromEntries(PUBLICATION_KEYS.map(key => [key, value[key]])));
}

function createPublication({ by, page, repo, path, hash, pr, at = new Date().toISOString(), id = newId() }) {
  const record = validPublication({ schema: PUBLICATION_SCHEMA, id, at, by: typeof by === "string" ? by.toLowerCase() : by, page, repo, path, hash, pr });
  if (!record) throw new Error(t("The publication could not be recorded: the page, the repository path, the pull request or the member is not valid."));
  return record;
}

const newer = (left, right) => Date.parse(left.at) > Date.parse(right.at) || (Date.parse(left.at) === Date.parse(right.at) && left.id > right.id);
const identityApi = app => { const api = app?.plugins?.plugins?.["orbit-identity"]?.api; return api?.version === 1 ? api : null; };

function followPage(app, path) {
  try {
    const next = identityApi(app)?.moves?.resolve?.(path);
    return typeof next === "string" && next ? next : path;
  } catch { return path; }
}

const isPublicationPath = path => storeLayout().placeOf(path)?.key === "publications";

async function publicationsFolder(plugin) {
  if (!plugin.publicationLayout) plugin.publicationLayout = storeLayout().watchLayout(plugin)();
  try { await plugin.publicationLayout; } catch { plugin.publicationLayout = null; }
  return storeLayout().place("publications");
}

async function readPublications(plugin) {
  const adapter = plugin.app?.vault?.adapter, folder = await publicationsFolder(plugin), cache = (plugin.publicationCache ||= new Map());
  if (!adapter) return [];
  let files;
  try { files = ((await adapter.list(folder))?.files || []).filter(path => path.endsWith(".json")); }
  catch {
    let present = true;
    try { present = await adapter.exists(folder); } catch { present = true; }
    if (!present) cache.clear();
    return present ? [...cache.values()].filter(entry => entry.record) : [];
  }
  const listed = new Set(files);
  for (const path of [...cache.keys()]) if (!listed.has(path)) cache.delete(path);
  await Promise.all(files.map(async path => {
    const cached = cache.get(path);
    if (cached?.record) return;
    try {
      const stat = typeof adapter.stat === "function" ? await adapter.stat(path) : null, stamp = stat ? `${stat.mtime}:${stat.size}` : "";
      if (cached && stamp && cached.stamp === stamp) return;
      const record = stat && !(stat.size <= PUBLICATION_BYTES_MAX) ? null : validPublication(JSON.parse(await adapter.read(path)), path.split("/").at(-1));
      cache.set(path, { path, record, stamp });
    } catch {
      cache.set(path, { path, record: null, stamp: "" });
    }
  }));
  return files.map(path => cache.get(path)).filter(entry => entry?.record);
}

async function latestPublications(plugin) {
  const latest = new Map();
  for (const { record } of await readPublications(plugin)) {
    const page = followPage(plugin.app, record.page), known = latest.get(page);
    if (!known || newer(record, known)) latest.set(page, record);
  }
  return latest;
}

async function recordPublication(plugin, fields) {
  const record = createPublication(fields), adapter = plugin.app.vault.adapter, folder = await publicationsFolder(plugin);
  const path = `${folder}/${record.id}.json`, cache = (plugin.publicationCache ||= new Map());
  if (!await adapter.exists(folder)) await adapter.mkdir(folder);
  await adapter.write(path, `${JSON.stringify(record, null, 2)}\n`);
  cache.set(path, { path, record, stamp: "" });
  const page = followPage(plugin.app, record.page);
  let removed = 0;
  for (const entry of await readPublications(plugin)) {
    if (entry.record.id === record.id || followPage(plugin.app, entry.record.page) !== page) continue;
    try { await adapter.remove(entry.path); cache.delete(entry.path); removed++; } catch { continue; }
  }
  return { record, path, removed };
}

const publicationInfo = record => Object.freeze({ repo: record.repo, path: record.path, hash: record.hash, pr: record.pr });

module.exports = {
  PUBLICATION_SCHEMA, PUBLICATION_KEYS, PUBLICATION_BYTES_MAX, validPublication, createPublication, followPage, isPublicationPath,
  publicationsFolder, readPublications, latestPublications, recordPublication, publicationInfo,
};
