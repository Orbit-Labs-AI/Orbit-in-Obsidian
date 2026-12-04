"use strict";
const { addDays, dayKey } = require("../../orbit-core/stats/stats");
const { digest } = require("../../orbit-core/collab/markdown");
const { AGENT_FOLDERS, rootNames } = require("../../orbit-collab-core/vault-paths");
const { ARCHIVE_FOLDER_SEGMENT, EXCLUDED_FOLDER_SEGMENT } = require("../../orbit-core/storage/vault-paths");
const { validLogin } = require("../../orbit-core/runtime/login");
const { SMALL_EDIT_WORDS, TERMS_DAY, DAY_KEY, FLAGS, skipPage, skipFile } = require("./stats-records");
const { createDayIndex } = require("./stats-index");

const STATS_CACHE_VERSION = 4, LEGACY_VERSION = 3, RETENTION_DAYS = 400, STATS_CACHE_SAVE_DELAY_MS = 10000;
const CACHE_FILE = Object.freeze(["plugins", "orbit-notify", "stats-cache", "days-v1.json"]);
const RULE_SEGMENTS = ["archive", "archives", "Archived", "归档", "private", "Private", "私有", "私人", "Notes"];
const SAMPLE_DIR = "团队/成员/Alice (@alice)/";
const RULE_PAGES = [
  ".hidden/Page.md", "Notes/Drawing.excalidraw.md", `${SAMPLE_DIR}任务与待办.md`,
  `${SAMPLE_DIR}个人看板.md`, `${SAMPLE_DIR}已完成任务 2026 Q1.md`,
];
const RULE_FILES = [".hidden/image.png", `${SAMPLE_DIR}orbit-member-folder.json`, "Notes/data.json"];
const deviceOffset = () => -new Date().getTimezoneOffset();
const deviceZone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ""; } catch { return ""; } };
const userIgnoreFilters = app => { try { const raw = app?.vault?.getConfig?.("userIgnoreFilters"); return Array.isArray(raw) ? raw.map(String) : []; } catch { return []; } };
const stopped = () => Object.assign(new Error("Orbit Notify is unloading."), { code: "ORBIT_STATS_STOPPED" });

function validRecord(day, val) {
  if (!DAY_KEY.test(day) || !val || typeof val !== "object" || val.day !== day || typeof val.key !== "string" || !val.series || typeof val.series !== "object" || Array.isArray(val.series)) return false;
  if (val.rounds !== undefined && !(Array.isArray(val.rounds) && val.rounds.every(e => Array.isArray(e) && e.length === 3))) return false;
  return Object.values(val.series).every(i => (
    i && typeof i === "object" && Array.isArray(i.hours) && i.pages && typeof i.pages === "object"
    && Array.isArray(i.terms) && Array.isArray(i.mentions) && i.mentions.every(e => Array.isArray(e) && e.length === 5)
    && Object.values(i.pages).every(e => Array.isArray(e) && e.length === FLAGS + 1)
  ));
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
  let roots = [];
  try { roots = [...new Set(rootNames(app))].sort(); } catch {}
  return digest(JSON.stringify({
    version: LEGACY_VERSION, roster: [...byId.values()].sort((a, b) => a.id.localeCompare(b.id)),
    exclusions: {
      ignoreFilters: userIgnoreFilters(app), roots,
      ignoreFn: typeof app?.metadataCache?.isUserIgnored === "function" ? String(app.metadataCache.isUserIgnored) : "",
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
const ACTIVE_TMPS = new Set(), WRITE_CHAINS = new Map();
let tmpSeq = 0;

function createStatsCache({ app, gitReader, logger = null, fs = require("node:fs"), paths = require("node:path"), now = () => Date.now(), setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  let generation = null, serial = 0, loading = null, saveTimer = null, writing = null, resolvedFile = "";
  let writes = 0, ignored = null, ignoreCheck = null, reportedNotIgnored = false, lastFailure = "", disposed = false;
  const stats = { reads: 0, writes: 0, wiped: 0, migrated: 0, removedTemporaries: 0, ignoreChecks: 0 };
  const clearSave = () => { if (saveTimer !== null) { clearTimer(saveTimer); saveTimer = null; } };
  const canFlush = cur => Boolean(!writing && cur && cur.dirty && !cur.pending && cur.writable);
  const runWrite = (cur, forceDisposing = false) => {
    const key = resolvedFile;
    const prev = (key && WRITE_CHAINS.get(key)) || writing || Promise.resolve();
    const t = prev.catch(() => {}).then(() => writeAsync(cur, forceDisposing)).finally(() => {
      if (writing === t) writing = null;
      if (key && WRITE_CHAINS.get(key) === t) WRITE_CHAINS.delete(key);
    });
    writing = t;
    if (key) WRITE_CHAINS.set(key, t);
    return t;
  };
  async function cacheFile() {
    try {
      const base = app?.vault?.adapter?.getBasePath?.();
      if (typeof base !== "string" || !base) return "";
      const home = paths.join(base, ...String(app.vault.configDir || ".obsidian").split("/"), ...CACHE_FILE.slice(0, 2));
      await fs.promises.stat(home);
      const file = paths.join(home, ...CACHE_FILE.slice(2));
      resolvedFile = file;
      return file;
    } catch { return ""; }
  }
  const isIgnored = () => (ignored === true ? Promise.resolve(true) : (ignoreCheck ||= (async () => {
    stats.ignoreChecks++;
    let ok = false;
    try { ok = await (await gitReader()).ignored([String(app?.vault?.configDir || ".obsidian"), ...CACHE_FILE].join("/")) === true; } catch { ok = false; }
    if (ok) ignored = true;
    else if (!disposed && !reportedNotIgnored) { reportedNotIgnored = true; logger?.warn?.("notify.stats-cache-not-ignored", {}); }
    return ok;
  })().finally(() => { ignoreCheck = null; })));
  const newGen = ({ key, zone, tz, rules, days = new Map(), index = null, pending = null, writable = false, dirty = false }) => ({
    serial: ++serial, key, zone, tz, rules, days, index: index || createDayIndex({ now }), revision: 0, dirty, writable, pending,
  });
  async function load(zone, tz, key, rules) {
    const base = { key, zone, tz, rules }, file = await cacheFile();
    if (!file || !(await isIgnored())) return newGen(base);
    const inFlight = WRITE_CHAINS.get(file);
    if (inFlight) await inFlight.catch(() => {});
    try {
      const folder = paths.dirname(file), name = paths.basename(file);
      for (const e of await fs.promises.readdir(folder)) {
        const full = paths.join(folder, e);
        if (e !== name && e.startsWith(`${name}.`) && e.endsWith(".tmp") && !ACTIVE_TMPS.has(full)) {
          await fs.promises.rm(full, { force: true });
          stats.removedTemporaries++;
        }
      }
    } catch {}
    let val = null;
    try { stats.reads++; val = JSON.parse(await fs.promises.readFile(file, "utf8")); }
    catch (err) { if (err?.code !== "ENOENT") logger?.warn?.("notify.stats-cache-ignored", { error: err?.code || err?.name || "Error" }); }
    const make = extra => newGen({ ...base, writable: true, ...extra });
    if (!val || (zone ? val.zone !== zone : val.tz !== tz)) { if (val) stats.wiped++; return make({ dirty: Boolean(val) }); }
    if (val.version === STATS_CACHE_VERSION) {
      const index = createDayIndex({ restored: val.index, now });
      if (val.rules === rules) return make({ days: readDays(val), index });
      stats.wiped++;
      return make({ index, dirty: true });
    }
    if (val.version === LEGACY_VERSION && typeof val.rules === "string") return make({ pending: { rules: val.rules, days: readDays(val) } });
    stats.wiped++;
    return make({ dirty: true });
  }
  function settleLegacy(current, { identity = "absent", members = () => [] } = {}) {
    const pending = current?.pending;
    if (!pending || identity === "starting") return;
    let ok = false;
    try { ok = legacyRulesDigest(app, members()) === pending.rules; } catch { ok = false; }
    current.pending = null;
    current.dirty = true;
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
        pendingLoad.promise = load(zone, tz, key, rules)
          .then(loaded => { if (loading === pendingLoad && !disposed) generation = loaded; return loaded; })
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
  function serialize(current) {
    const oldest = addDays(dayKey(now()), -(RETENTION_DAYS - 1));
    for (const day of [...current.days.keys()]) if (day < oldest) current.days.delete(day);
    return JSON.stringify({
      version: STATS_CACHE_VERSION, tz: current.tz, zone: current.zone, rules: current.rules,
      index: current.index.snapshot(), days: Object.fromEntries([...current.days].sort((a, b) => (a[0] < b[0] ? -1 : 1))),
    });
  }
  const onWriteOk = () => { writes++; stats.writes++; lastFailure = ""; };
  const onWriteErr = (cur, err) => {
    cur.dirty = true;
    const code = err?.code || err?.name || "Error";
    if (code !== lastFailure) { lastFailure = code; logger?.warn?.("notify.stats-cache-write-failed", { error: code }); }
  };
  const tempOf = file => `${file}.${process.pid}.${++tmpSeq}.tmp`;
  async function writeAsync(current, forceDisposing = false) {
    if (!current || !current.dirty || current.pending || (!forceDisposing && current !== generation)) return;
    if (!current.writable) { current.writable = await isIgnored(); if (!current.writable || (!forceDisposing && current !== generation)) return; }
    const file = await cacheFile();
    if (!file) return;
    current.dirty = false;
    const text = serialize(current), temp = tempOf(file);
    ACTIVE_TMPS.add(temp);
    try {
      await fs.promises.mkdir(paths.dirname(file), { recursive: true });
      await fs.promises.writeFile(temp, text, "utf8");
      await fs.promises.rename(temp, file);
      onWriteOk();
    } catch (err) {
      await fs.promises.rm(temp, { force: true }).catch(() => {});
      onWriteErr(current, err);
    } finally {
      ACTIVE_TMPS.delete(temp);
    }
  }
  function save() { clearSave(); return runWrite(generation); }
  function schedule(cur) { if (!cur || disposed) return; cur.dirty = true; if (saveTimer === null) saveTimer = setTimer(() => { saveTimer = null; void save(); }, STATS_CACHE_SAVE_DELAY_MS); }
  function flushSync() {
    clearSave();
    const cur = generation;
    if (!canFlush(cur) || !resolvedFile || WRITE_CHAINS.has(resolvedFile) || typeof fs.writeFileSync !== "function" || typeof fs.renameSync !== "function") return false;
    cur.dirty = false;
    const text = serialize(cur), temp = tempOf(resolvedFile);
    ACTIVE_TMPS.add(temp);
    try {
      fs.mkdirSync?.(paths.dirname(resolvedFile), { recursive: true });
      fs.writeFileSync(temp, text, "utf8");
      fs.renameSync(temp, resolvedFile);
      onWriteOk();
      return true;
    } catch (err) {
      try { fs.rmSync?.(temp, { force: true }); } catch {}
      onWriteErr(cur, err);
      return false;
    } finally {
      ACTIVE_TMPS.delete(temp);
    }
  }
  function dispose() {
    if (disposed) return writing || Promise.resolve();
    clearSave();
    const cur = generation;
    disposed = true;
    generation = loading = null;
    if (cur && cur.dirty && !cur.pending && cur.writable) return runWrite(cur, true);
    return writing || Promise.resolve();
  }
  return {
    open, changed(cur) { cur.revision++; schedule(cur); }, schedule, save, flushSync, dispose,
    get current() { return generation; }, get writing() { return Boolean(writing); },
    get timerPending() { return saveTimer !== null; }, get stats() { return { ...stats, writes }; },
  };
}
module.exports = { STATS_CACHE_VERSION, STATS_CACHE_SAVE_DELAY_MS, createStatsCache, rulesDigest, legacyRulesDigest };
