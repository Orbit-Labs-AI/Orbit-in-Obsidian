"use strict";

const { newId, isUuid } = require("../../orbit-core/runtime/ids");
const { validLogin } = require("../../orbit-core/runtime/login");
const { t } = require("../../orbit-core/runtime/i18n");
const { removeRecord } = require("../../orbit-core/collab/store-removals");
const storeLayout = () => require("../../orbit-core/collab/store-layout");

const PUBLICATION_SCHEMA = 1;
const PUBLICATION_KEYS = Object.freeze(["schema", "id", "at", "by", "page", "repo", "path", "hash", "pr"]);
const PUBLICATION_BYTES_MAX = 8192;
const REPO = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/;
const HASH = /^[0-9a-f]{12}$/;
const DAY = 864e5;
const ISO = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/;
const mdPath = v => typeof v === "string" && v.length > 0 && v.length <= 1024
  && /\.md$/i.test(v) && !/[\\\x00-\x1f]/.test(v) && v.split("/").every(p => p && p !== "." && p !== "..");

function validPublication(v, name = "") {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  if (Object.keys(v).length !== PUBLICATION_KEYS.length || !PUBLICATION_KEYS.every(k => Object.hasOwn(v, k))) return null;
  if (v.schema !== PUBLICATION_SCHEMA || !isUuid(v.id) || (name && name !== `${v.id}.json`)) return null;
  if (typeof v.at !== "string" || !ISO.test(v.at) || !Number.isFinite(Date.parse(v.at)) || !validLogin(v.by)) return null;
  if (!mdPath(v.page) || typeof v.repo !== "string" || !REPO.test(v.repo) || !mdPath(v.path)) return null;
  if (typeof v.hash !== "string" || !HASH.test(v.hash) || !Number.isSafeInteger(v.pr) || v.pr < 1) return null;
  return Object.freeze(Object.fromEntries(PUBLICATION_KEYS.map(k => [k, v[k]])));
}

function createPublication({ by, page, repo, path, hash, pr, at = new Date().toISOString(), id = newId() }) {
  const rec = validPublication({
    schema: PUBLICATION_SCHEMA,
    id,
    at,
    by: typeof by === "string" ? by.toLowerCase() : by,
    page,
    repo,
    path,
    hash,
    pr,
  });
  if (!rec) throw new Error(t("The publication could not be recorded: the page, the repository path, the pull request or the member is not valid."));
  return rec;
}

const newer = (a, b) => Date.parse(a.at) > Date.parse(b.at) || (Date.parse(a.at) === Date.parse(b.at) && a.id > b.id);
const movesOf = app => {
  const api = app?.plugins?.plugins?.["orbit-identity"]?.api;
  return api?.version === 1 ? api.moves || null : null;
};
async function movesRead(app) {
  const moves = movesOf(app);
  if (!moves) return true;
  try { return typeof moves.trail === "function" && await moves.current() === true; } catch { return false; }
}
function standingAt(app, paths) {
  const spelled = path => [path, path.normalize("NFC"), path.normalize("NFD")].find(name => app.vault.getAbstractFileByPath(name));
  return [...new Set(paths.map(spelled).filter(Boolean))];
}
function pagesOf(app, record, clockError = 0) {
  const { page } = record, moves = movesOf(app), standing = paths => standingAt(app, paths), named = standing([page]);
  try {
    const places = moves?.trail ? moves.trail(page, { since: Date.parse(record.at) + clockError, here: true }) : [page], pages = standing(places);
    if (pages.length || named.length || !places.length) return pages;
    const last = moves?.resolve?.(page, { sure: true });
    return last ? standing([last]) : [];
  } catch { return named; }
}
function mayBeBack(app, record, page) {
  const moves = movesOf(app);
  try { return Boolean(moves) && moves.isCommitted?.(page) !== true && standingAt(app, moves.trail(record.page, { since: Date.parse(record.at) })).includes(page); }
  catch { return true; }
}
const isOnly = (pages, page) => pages.length === 1 && pages[0] === page;
const isPublicationPath = path => storeLayout().placeOf(path)?.key === "publications";

async function publicationsFolder(plugin) {
  if (!plugin.publicationLayout) plugin.publicationLayout = storeLayout().watchLayout(plugin)();
  try { await plugin.publicationLayout; } catch { plugin.publicationLayout = null; }
  return storeLayout().place("publications");
}

async function readPublications(plugin) {
  const adapter = plugin.app?.vault?.adapter;
  const folder = await publicationsFolder(plugin);
  const cache = (plugin.publicationCache ||= new Map());
  if (!adapter) return [];
  let files;
  try {
    files = ((await adapter.list(folder))?.files || []).filter(p => p.endsWith(".json"));
  } catch {
    let present = true;
    try { present = await adapter.exists(folder); } catch {}
    if (!present) cache.clear();
    return present ? [...cache.values()].filter(e => e.record) : [];
  }
  const listed = new Set(files);
  for (const p of [...cache.keys()]) if (!listed.has(p)) cache.delete(p);
  await Promise.all(files.map(async path => {
    const cached = cache.get(path);
    if (cached?.record) return;
    try {
      const stat = typeof adapter.stat === "function" ? await adapter.stat(path) : null;
      const stamp = stat ? `${stat.mtime}:${stat.size}` : "";
      if (cached && stamp && cached.stamp === stamp) return;
      const record = stat && !(stat.size <= PUBLICATION_BYTES_MAX)
        ? null
        : validPublication(JSON.parse(await adapter.read(path)), path.split("/").at(-1));
      cache.set(path, { path, record, stamp });
    } catch {
      cache.set(path, { path, record: null, stamp: "" });
    }
  }));
  return files.map(p => cache.get(p)).filter(e => e?.record);
}

async function latestPublications(plugin) {
  const latest = new Map();
  for (const { record } of await readPublications(plugin)) {
    const [page] = pagesOf(plugin.app, record);
    const known = latest.get(page);
    if (page && (!known || newer(record, known))) latest.set(page, record);
  }
  return latest;
}

async function publicationOf(plugin, page) {
  const entries = await readPublications(plugin), complete = await movesRead(plugin.app);
  let found = null, doubt = false;
  for (const { record } of entries) {
    const pages = pagesOf(plugin.app, record);
    if (isOnly(pages, page) && (complete || record.page === page)) { if (!found || newer(record, found)) found = record; }
    else if (!complete || pages.includes(page) || (!pages.length && mayBeBack(plugin.app, record, page))) doubt = true;
  }
  return { record: found, unsure: !found && doubt };
}

async function recordPublication(plugin, fields, check = null) {
  let record = createPublication(fields);
  if (!fields.at) {
    const stamp = Math.max(Date.parse(record.at), (plugin.lastPublicationTime || 0) + 1);
    plugin.lastPublicationTime = stamp;
    record = createPublication({ ...record, at: new Date(stamp).toISOString() });
  }
  const adapter = plugin.app.vault.adapter;
  const folder = await publicationsFolder(plugin);
  const path = `${folder}/${record.id}.json`;
  const previous = await readPublications(plugin), complete = await movesRead(plugin.app);
  const cache = (plugin.publicationCache ||= new Map());
  if (!(await adapter.exists(folder))) {
    check?.();
    try { await adapter.mkdir(folder); }
    catch (err) { if (!(await adapter.exists(folder))) throw err; }
  }
  check?.();
  await adapter.write(path, `${JSON.stringify(record, null, 2)}\n`);
  cache.set(path, { path, record, stamp: "" });
  let removed = 0;
  for (const entry of complete ? previous : []) {
    if (!newer(record, entry.record) || ![-DAY, 0, DAY].every(clockError => isOnly(pagesOf(plugin.app, entry.record, clockError), record.page))) continue;
    check?.();
    try { await removeRecord(plugin.app, entry.path); cache.delete(entry.path); removed++; }
    catch { plugin.logger?.warn?.("projects.publish-cleanup-failed", { code: "record" }); }
  }
  return { record, path, removed };
}

const publicationInfo = r => Object.freeze({ repo: r.repo, path: r.path, hash: r.hash, pr: r.pr });

module.exports = {
  PUBLICATION_SCHEMA, PUBLICATION_KEYS, PUBLICATION_BYTES_MAX,
  validPublication, createPublication, isPublicationPath,
  publicationsFolder, readPublications, latestPublications, publicationOf, recordPublication, publicationInfo,
};
