"use strict";
const { addDays, dayKey } = require("../../orbit-collab-core/stats");
const { digest } = require("../../orbit-collab-core/markdown");
const { AGENT_FOLDERS, rootNames } = require("../../orbit-collab-core/vault-paths");
const { ARCHIVE_FOLDER_SEGMENT, EXCLUDED_FOLDER_SEGMENT } = require("../../orbit-core/storage/vault-paths");
const { validLogin } = require("../../orbit-core/runtime/login");
const { SMALL_EDIT_WORDS, TERMS_DAY, DAY_KEY, FLAGS, skipPage, skipFile } = require("./stats-records");
const { createDayIndex } = require("./stats-index");

const STATS_CACHE_VERSION = 4, STATS_LEGACY_CACHE_VERSION = 3, STATS_CACHE_RETENTION_DAYS = 400, STATS_CACHE_SAVE_DELAY_MS = 10000;
const STATS_CACHE_FILE = Object.freeze(["plugins", "orbit-notify", "stats-cache", "days-v1.json"]);
const RULE_SEGMENTS = ["archive", "archives", "Archived", "归档", "private", "Private", "私有", "私人", "Notes"];
const RULE_PAGES = [".hidden/Page.md", "Notes/Drawing.excalidraw.md", "团队/成员/Alice (@alice)/任务与待办.md", "团队/成员/Alice (@alice)/个人看板.md", "团队/成员/Alice (@alice)/已完成任务 2026 Q1.md"];
const RULE_FILES = [".hidden/image.png", "团队/成员/Alice (@alice)/orbit-member-folder.json", "Notes/data.json"];
const deviceOffset = () => -new Date().getTimezoneOffset();
const deviceZone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ""; } catch { return ""; } };
const userIgnoreFilters = app => { try { const raw = app?.vault?.getConfig?.("userIgnoreFilters"); return Array.isArray(raw) ? raw.map(String) : []; } catch { return []; } };
const stopped = () => Object.assign(new Error("Orbit Notify is unloading."), { code: "ORBIT_STATS_STOPPED" });

function validRecord(day, val) {
  if (!DAY_KEY.test(day) || !val || typeof val !== "object" || val.day !== day || typeof val.key !== "string" || !val.series || typeof val.series !== "object" || Array.isArray(val.series)) return false;
  if (val.rounds !== undefined && !(Array.isArray(val.rounds) && val.rounds.every(e => Array.isArray(e) && e.length === 3))) return false;
  return Object.values(val.series).every(i => i && typeof i === "object" && Array.isArray(i.hours) && i.pages && typeof i.pages === "object"
    && Array.isArray(i.terms) && Array.isArray(i.mentions) && i.mentions.every(e => Array.isArray(e) && e.length === 5)
    && Object.values(i.pages).every(e => Array.isArray(e) && e.length === FLAGS + 1));
}
function rulesDigest(app) {
  const tops = [...new Set([...Object.values(AGENT_FOLDERS).flat(), ...RULE_SEGMENTS])];
  const pages = [...RULE_PAGES, ...tops.flatMap(t => [`${t}/Page.md`, `Notes/${t}/Page.md`])];
  const files = [...RULE_FILES, ...tops.map(t => `${t}/image.png`)];
  return digest(JSON.stringify({
    version: STATS_CACHE_VERSION, ignoreFilters: userIgnoreFilters(app), agentFolders: AGENT_FOLDERS,
    archivePattern: ARCHIVE_FOLDER_SEGMENT.source, protectedPattern: EXCLUDED_FOLDER_SEGMENT.source,
    pages: pages.map(p => [p, skipPage(p)]), files: files.map(p => [p, skipFile(p)]),
    smallEditWords: SMALL_EDIT_WORDS, termsDay: TERMS_DAY,
  }));
}
function legacyRulesDigest(app, members) {
  const byId = new Map();
  for (const m of members || []) {
    const id = String((typeof m === "string" ? m : m?.id) || "").toLowerCase();
    if (!validLogin(id)) continue;
    const prev = byId.get(id), label = typeof m?.label === "string" ? m.label.trim() : "";
    byId.set(id, { id, label: prev?.label || label, agent: Boolean(prev?.agent || m?.agent === true) });
  }
  const roots = (() => { try { return [...new Set(rootNames(app))].sort(); } catch { return []; } })();
  return digest(JSON.stringify({
    version: STATS_LEGACY_CACHE_VERSION,
    roster: [...byId.values()].sort((a, b) => a.id.localeCompare(b.id)),
    exclusions: {
      ignoreFilters: userIgnoreFilters(app), roots, ignoreFn: typeof app?.metadataCache?.isUserIgnored === "function" ? String(app.metadataCache.isUserIgnored) : "",
      scopeExcluded: [], archivePattern: "archive|archives|archived|归档", protectedPattern: "private|archive|archives|archived|私有|私人|归档",
      agentFolders: Object.values(AGENT_FOLDERS).map(n => n[0]), smallEditWords: SMALL_EDIT_WORDS, termsDay: TERMS_DAY,
    },
  }));
}
function readDays(val) {
  const days = new Map();
  for (const [day, rec] of Object.entries(val?.days && typeof val.days === "object" ? val.days : {})) if (validRecord(day, rec)) days.set(day, rec);
  return days;
}
function createStatsCache({ app, gitReader, logger = null, fs = require("node:fs"), paths = require("node:path"), now = () => Date.now(), setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  let generation = null, serial = 0, loading = null, saveTimer = null, writing = null, writes = 0, ignored = null, ignoreCheck = null, reportedNotIgnored = false, lastFailure = "", disposed = false;
  const stats = { reads: 0, writes: 0, wiped: 0, migrated: 0, removedTemporaries: 0, ignoreChecks: 0 };
  async function cacheFile() {
    try {
      const base = app?.vault?.adapter?.getBasePath?.();
      if (typeof base !== "string" || !base) return "";
      const home = paths.join(base, ...String(app.vault.configDir || ".obsidian").split("/"), ...STATS_CACHE_FILE.slice(0, 2));
      await fs.promises.stat(home);
      return paths.join(home, ...STATS_CACHE_FILE.slice(2));
    } catch { return ""; }
  }
  const isIgnored = () => (ignored === true ? Promise.resolve(true) : (ignoreCheck ||= (async () => {
    stats.ignoreChecks++;
    let ok = false;
    try { ok = await (await gitReader()).ignored([String(app?.vault?.configDir || ".obsidian"), ...STATS_CACHE_FILE].join("/")) === true; } catch { ok = false; }
    if (ok) ignored = true;
    else if (!disposed && !reportedNotIgnored) { reportedNotIgnored = true; logger?.warn?.("notify.stats-cache-not-ignored", {}); }
    return ok;
  })().finally(() => { ignoreCheck = null; })));
  const newGen = ({ key, zone, tz, rules, days = new Map(), index = null, pending = null, writable = false, dirty = false }) => ({
    serial: ++serial, key, zone, tz, rules, days, index: index || createDayIndex({ now }), revision: 0, dirty, writable, pending,
  });
  async function load(zone, tz, key, rules) {
    const file = await cacheFile();
    if (!file) return newGen({ key, zone, tz, rules });
    const writable = await isIgnored();
    if (!writable) return newGen({ key, zone, tz, rules });
    try {
      const folder = paths.dirname(file), name = paths.basename(file);
      for (const entry of await fs.promises.readdir(folder)) {
        if (entry !== name && entry.startsWith(`${name}.`) && entry.endsWith(".tmp")) {
          await fs.promises.rm(paths.join(folder, entry), { force: true });
          stats.removedTemporaries++;
        }
      }
    } catch {}
    let val = null;
    try { stats.reads++; val = JSON.parse(await fs.promises.readFile(file, "utf8")); }
    catch (err) { if (err?.code !== "ENOENT") logger?.warn?.("notify.stats-cache-ignored", { error: err?.code || err?.name || "Error" }); }
    if (!val || (zone ? val.zone !== zone : val.tz !== tz)) {
      if (val) stats.wiped++;
      return newGen({ key, zone, tz, rules, writable, dirty: Boolean(val) });
    }
    if (val.version === STATS_CACHE_VERSION) {
      const index = createDayIndex({ restored: val.index, now });
      if (val.rules === rules) return newGen({ key, zone, tz, rules, days: readDays(val), index, writable });
      stats.wiped++;
      return newGen({ key, zone, tz, rules, index, writable, dirty: true });
    }
    if (val.version === STATS_LEGACY_CACHE_VERSION && typeof val.rules === "string") {
      return newGen({ key, zone, tz, rules, writable, pending: { rules: val.rules, days: readDays(val) } });
    }
    stats.wiped++;
    return newGen({ key, zone, tz, rules, writable, dirty: true });
  }
  function settleLegacy(current, { identity = "absent", members = () => [] } = {}) {
    const pending = current?.pending;
    if (!pending || identity === "starting") return;
    let ok = false;
    try { ok = legacyRulesDigest(app, members()) === pending.rules; } catch { ok = false; }
    current.pending = null; current.dirty = true;
    if (!ok) { stats.wiped++; return; }
    let adopted = 0;
    for (const [day, rec] of pending.days) if (!current.days.has(day)) { current.days.set(day, rec); adopted++; }
    if (adopted) { current.revision++; stats.migrated += adopted; }
  }
  async function open(context = {}) {
    if (disposed) throw stopped();
    const zone = deviceZone(), tz = deviceOffset(), key = zone ? `zone:${zone}` : `tz:${tz}`, rules = rulesDigest(app);
    if (!generation || generation.key !== key) {
      if (!loading || loading.key !== key) {
        const pendingLoad = { key, promise: null };
        pendingLoad.promise = load(zone, tz, key, rules).then(loaded => { if (loading === pendingLoad && !disposed) generation = loaded; return loaded; })
          .finally(() => { if (loading === pendingLoad) loading = null; });
        loading = pendingLoad;
      }
      await loading.promise;
    }
    if (disposed || !generation) throw stopped();
    if (generation.rules !== rules) {
      stats.wiped++;
      generation = newGen({ key, zone, tz, rules, index: generation.index, pending: generation.pending, writable: generation.writable, dirty: true });
    }
    settleLegacy(generation, context);
    return generation;
  }
  const canWrite = current => Boolean(current && current === generation && current.dirty && !current.pending);
  function serialize(current) {
    const oldest = addDays(dayKey(now()), -(STATS_CACHE_RETENTION_DAYS - 1));
    for (const day of [...current.days.keys()]) if (day < oldest) current.days.delete(day);
    return JSON.stringify({
      version: STATS_CACHE_VERSION, tz: current.tz, zone: current.zone, rules: current.rules,
      index: current.index.snapshot(), days: Object.fromEntries([...current.days].sort((a, b) => (a[0] < b[0] ? -1 : 1))),
    });
  }
  async function writeAsync(current, forceDisposing = false) {
    if (!current || !current.dirty || current.pending || (!forceDisposing && current !== generation)) return;
    if (!current.writable) {
      current.writable = await isIgnored();
      if (!current.writable || (!forceDisposing && current !== generation)) return;
    }
    const file = await cacheFile();
    if (!file) return;
    current.dirty = false;
    const text = serialize(current), temp = `${file}.tmp`;
    try {
      await fs.promises.mkdir(paths.dirname(file), { recursive: true });
      await fs.promises.writeFile(temp, text, "utf8");
      await fs.promises.rename(temp, file);
      writes++; stats.writes++; lastFailure = "";
    } catch (err) {
      current.dirty = true;
      const code = err?.code || err?.name || "Error";
      if (code !== lastFailure) { lastFailure = code; logger?.warn?.("notify.stats-cache-write-failed", { error: code }); }
    }
  }
  function save() {
    if (saveTimer !== null) { clearTimer(saveTimer); saveTimer = null; }
    const current = generation;
    const tracked = (writing || Promise.resolve()).catch(() => {}).then(() => writeAsync(current)).finally(() => { if (writing === tracked) writing = null; });
    writing = tracked;
    return tracked;
  }
  function schedule(current) {
    if (!current || disposed) return;
    current.dirty = true;
    if (saveTimer === null) saveTimer = setTimer(() => { saveTimer = null; void save(); }, STATS_CACHE_SAVE_DELAY_MS);
  }
  function flushSync() {
    if (saveTimer !== null) { clearTimer(saveTimer); saveTimer = null; }
    const current = generation;
    if (writing || !canWrite(current) || !current.writable) return false;
    void save();
    return true;
  }
  function dispose() {
    if (disposed) return;
    if (saveTimer !== null) { clearTimer(saveTimer); saveTimer = null; }
    const current = generation;
    disposed = true;
    generation = loading = null;
    if (!writing && current && current.dirty && !current.pending && current.writable) {
      const tracked = writeAsync(current, true).finally(() => { if (writing === tracked) writing = null; });
      writing = tracked;
    }
  }
  return {
    open, changed(current) { current.revision++; schedule(current); }, schedule, save, flushSync, dispose,
    get current() { return generation; }, get writing() { return Boolean(writing); }, get timerPending() { return saveTimer !== null; }, get stats() { return { ...stats, writes }; },
  };
}
module.exports = { STATS_CACHE_VERSION, STATS_CACHE_SAVE_DELAY_MS, createStatsCache, rulesDigest, legacyRulesDigest, validRecord };
