"use strict";

const { addDays, dayKey } = require("../../orbit-collab-core/stats");
const { digest } = require("../../orbit-collab-core/markdown");
const { AGENT_FOLDERS, rootNames } = require("../../orbit-collab-core/vault-paths");
const { ARCHIVE_FOLDER_SEGMENT, EXCLUDED_FOLDER_SEGMENT } = require("../../orbit-core/storage/vault-paths");
const { validLogin } = require("../../orbit-core/runtime/login");
const { SMALL_EDIT_WORDS, TERMS_DAY, DAY_KEY, FLAGS, skipPage, skipFile } = require("./stats-records");
const { createDayIndex } = require("./stats-index");

const STATS_CACHE_VERSION = 4;
const STATS_LEGACY_CACHE_VERSION = 3;
const STATS_CACHE_RETENTION_DAYS = 400;
const STATS_CACHE_SAVE_DELAY_MS = 10000;
const STATS_CACHE_FILE = Object.freeze(["plugins", "orbit-notify", "stats-cache", "days-v1.json"]);
const STATS_CACHE_TEMPORARY_SUFFIX = ".tmp";
const STATS_RULE_SEGMENTS = Object.freeze(["archive", "archives", "Archived", "归档", "private", "Private", "私有", "私人", "Notes"]);
const STATS_RULE_PAGES = Object.freeze([
  ".hidden/Page.md", "Notes/Drawing.excalidraw.md",
  "团队/成员/Alice (@alice)/任务与待办.md", "团队/成员/Alice (@alice)/个人看板.md", "团队/成员/Alice (@alice)/已完成任务 2026 Q1.md",
]);
const STATS_RULE_FILES = Object.freeze([".hidden/image.png", "团队/成员/Alice (@alice)/orbit-member-folder.json", "Notes/data.json"]);

function ruleProbes() {
  const tops = [...new Set([...Object.values(AGENT_FOLDERS).flat(), ...STATS_RULE_SEGMENTS])];
  return {
    pages: [...STATS_RULE_PAGES, ...tops.flatMap(top => [`${top}/Page.md`, `Notes/${top}/Page.md`])],
    files: [...STATS_RULE_FILES, ...tops.map(top => `${top}/image.png`)],
  };
}

const deviceOffset = () => -new Date().getTimezoneOffset();
const deviceZone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ""; } catch { return ""; } };

function validRecord(day, value) {
  if (!DAY_KEY.test(day) || !value || typeof value !== "object" || value.day !== day || typeof value.key !== "string" || !value.series || typeof value.series !== "object" || Array.isArray(value.series)) return false;
  if (value.rounds !== undefined && !(Array.isArray(value.rounds) && value.rounds.every(entry => Array.isArray(entry) && entry.length === 3))) return false;
  return Object.values(value.series).every(item => (
    item && typeof item === "object" && Array.isArray(item.hours) && item.pages && typeof item.pages === "object"
    && Array.isArray(item.terms) && Array.isArray(item.mentions)
    && item.mentions.every(entry => Array.isArray(entry) && entry.length === 5)
    && Object.values(item.pages).every(entry => Array.isArray(entry) && entry.length === FLAGS + 1)
  ));
}

function userIgnoreFilters(app) {
  try {
    const raw = app?.vault?.getConfig?.("userIgnoreFilters");
    return Array.isArray(raw) ? raw.map(String) : [];
  } catch { return []; }
}

function rulesDigest(app) {
  const probes = ruleProbes();
  return digest(JSON.stringify({
    version: STATS_CACHE_VERSION,
    ignoreFilters: userIgnoreFilters(app),
    agentFolders: AGENT_FOLDERS,
    archivePattern: ARCHIVE_FOLDER_SEGMENT.source,
    protectedPattern: EXCLUDED_FOLDER_SEGMENT.source,
    pages: probes.pages.map(path => [path, skipPage(path)]),
    files: probes.files.map(path => [path, skipFile(path)]),
    smallEditWords: SMALL_EDIT_WORDS,
    termsDay: TERMS_DAY,
  }));
}

function legacyRulesDigest(app, members) {
  const byId = new Map();
  for (const member of members || []) {
    const id = String((typeof member === "string" ? member : member?.id) || "").toLowerCase();
    if (!validLogin(id)) continue;
    const prev = byId.get(id);
    const label = typeof member?.label === "string" ? member.label.trim() : "";
    byId.set(id, { id, label: prev?.label || label, agent: Boolean(prev?.agent || member?.agent === true) });
  }
  const roots = (() => { try { return [...new Set(rootNames(app))].sort(); } catch { return []; } })();
  const ignoreFn = typeof app?.metadataCache?.isUserIgnored === "function" ? String(app.metadataCache.isUserIgnored) : "";
  return digest(JSON.stringify({
    version: STATS_LEGACY_CACHE_VERSION,
    roster: [...byId.values()].sort((a, b) => a.id.localeCompare(b.id)),
    exclusions: {
      ignoreFilters: userIgnoreFilters(app),
      roots,
      ignoreFn,
      scopeExcluded: [],
      archivePattern: "archive|archives|archived|归档",
      protectedPattern: "private|archive|archives|archived|私有|私人|归档",
      agentFolders: Object.values(AGENT_FOLDERS).map(names => names[0]),
      smallEditWords: SMALL_EDIT_WORDS,
      termsDay: TERMS_DAY,
    },
  }));
}

function readDays(value) {
  const days = new Map();
  for (const [day, record] of Object.entries(value?.days && typeof value.days === "object" ? value.days : {})) {
    if (validRecord(day, record)) days.set(day, record);
  }
  return days;
}

function createStatsCache({ app, gitReader, logger = null, fs = require("node:fs"), paths = require("node:path"), now = () => Date.now(), setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  let generation = null;
  let serial = 0;
  let loading = null;
  let saveTimer = null;
  let writing = null;
  let writes = 0;
  let ignored = null;
  let ignoreCheck = null;
  let reportedNotIgnored = false;
  let lastFailure = "";
  let disposed = false;
  const stats = { reads: 0, writes: 0, wiped: 0, migrated: 0, removedTemporaries: 0, ignoreChecks: 0 };

  function cacheFile() {
    try {
      const base = app?.vault?.adapter?.getBasePath?.();
      if (typeof base !== "string" || !base || !fs.existsSync(base)) return "";
      const home = paths.join(base, ...String(app.vault.configDir || ".obsidian").split("/"), ...STATS_CACHE_FILE.slice(0, 2));
      return fs.existsSync(home) ? paths.join(home, ...STATS_CACHE_FILE.slice(2)) : "";
    } catch { return ""; }
  }

  function isIgnored() {
    if (ignored === true) return Promise.resolve(true);
    return (ignoreCheck ||= (async () => {
      stats.ignoreChecks++;
      let answer = false;
      try {
        answer = await (await gitReader()).ignored([String(app?.vault?.configDir || ".obsidian"), ...STATS_CACHE_FILE].join("/"));
      } catch { answer = false; }
      if (answer === true) ignored = true;
      else if (!disposed && !reportedNotIgnored) {
        reportedNotIgnored = true;
        logger?.warn?.("notify.stats-cache-not-ignored", {});
      }
      return answer === true;
    })().finally(() => { ignoreCheck = null; }));
  }

  function newGeneration({ key, zone, tz, rules, days = new Map(), index = null, pending = null }) {
    return { serial: ++serial, key, zone, tz, rules, days, index: index || createDayIndex({ now }), revision: 0, dirty: false, writable: false, pending };
  }

  async function readFile(file) {
    try {
      stats.reads++;
      return JSON.parse(await fs.promises.readFile(file, "utf8"));
    } catch (error) {
      if (error?.code !== "ENOENT") logger?.warn?.("notify.stats-cache-ignored", { error: error?.code || error?.name || "Error" });
      return null;
    }
  }

  async function removeTemporaries(file) {
    try {
      const folder = paths.dirname(file), name = paths.basename(file);
      for (const entry of await fs.promises.readdir(folder)) {
        if (entry !== name && entry.startsWith(`${name}.`) && entry.endsWith(STATS_CACHE_TEMPORARY_SUFFIX)) {
          await fs.promises.rm(paths.join(folder, entry), { force: true });
          stats.removedTemporaries++;
        }
      }
    } catch { return; }
  }

  async function load(zone, tz, key, rules) {
    const fresh = newGeneration({ key, zone, tz, rules });
    const file = cacheFile();
    if (!file) return fresh;
    fresh.writable = await isIgnored();
    if (!fresh.writable) return fresh;
    await removeTemporaries(file);
    const value = await readFile(file);
    if (!value || (zone ? value.zone !== zone : value.tz !== tz)) {
      if (value) { fresh.dirty = true; stats.wiped++; }
      return fresh;
    }
    if (value.version === STATS_CACHE_VERSION) {
      const index = createDayIndex({ restored: value.index, now });
      if (value.rules === rules) {
        const kept = newGeneration({ key, zone, tz, rules, days: readDays(value), index });
        kept.writable = true;
        return kept;
      }
      const wiped = newGeneration({ key, zone, tz, rules, index });
      wiped.writable = true;
      wiped.dirty = true;
      stats.wiped++;
      return wiped;
    }
    if (value.version === STATS_LEGACY_CACHE_VERSION && typeof value.rules === "string") {
      fresh.pending = { rules: value.rules, days: readDays(value) };
      return fresh;
    }
    fresh.dirty = true;
    stats.wiped++;
    return fresh;
  }

  function settleLegacy(current, { identity = "absent", members = () => [] } = {}) {
    const pending = current?.pending;
    if (!pending || identity === "starting") return;
    let matches = false;
    try { matches = legacyRulesDigest(app, members()) === pending.rules; } catch { matches = false; }
    current.pending = null;
    current.dirty = true;
    if (!matches) { stats.wiped++; return; }
    let adopted = 0;
    for (const [day, record] of pending.days) {
      if (current.days.has(day)) continue;
      current.days.set(day, record);
      adopted++;
    }
    if (adopted) current.revision++;
    stats.migrated += adopted;
  }

  async function open(context = {}) {
    if (disposed) throw Object.assign(new Error("Orbit Notify is unloading."), { code: "ORBIT_STATS_STOPPED" });
    const zone = deviceZone(), tz = deviceOffset(), key = zone ? `zone:${zone}` : `tz:${tz}`, rules = rulesDigest(app);
    if (!generation || generation.key !== key) {
      if (!loading || loading.key !== key) {
        const pendingLoad = { key, promise: null };
        pendingLoad.promise = load(zone, tz, key, rules).then(loaded => {
          if (loading === pendingLoad && !disposed) generation = loaded;
          return loaded;
        }).finally(() => { if (loading === pendingLoad) loading = null; });
        loading = pendingLoad;
      }
      await loading.promise;
    }
    if (disposed || !generation) throw Object.assign(new Error("Orbit Notify is unloading."), { code: "ORBIT_STATS_STOPPED" });
    if (generation.rules !== rules) {
      const replaced = newGeneration({ key, zone, tz, rules, index: generation.index, pending: generation.pending });
      replaced.writable = generation.writable;
      replaced.dirty = true;
      stats.wiped++;
      generation = replaced;
    }
    settleLegacy(generation, context);
    return generation;
  }

  function prune(current) {
    const oldest = addDays(dayKey(now()), -(STATS_CACHE_RETENTION_DAYS - 1));
    for (const day of [...current.days.keys()]) if (day < oldest) current.days.delete(day);
  }

  function serialize(current) {
    prune(current);
    return JSON.stringify({
      version: STATS_CACHE_VERSION,
      tz: current.tz,
      zone: current.zone,
      rules: current.rules,
      index: current.index.snapshot(),
      days: Object.fromEntries([...current.days].sort((a, b) => (a[0] < b[0] ? -1 : 1))),
    });
  }

  function canWrite(current) {
    return Boolean(current && current === generation && current.dirty && !current.pending);
  }

  async function writeAsync(current) {
    if (!canWrite(current)) return;
    if (!current.writable) {
      current.writable = await isIgnored();
      if (!current.writable || current !== generation) return;
    }
    const file = cacheFile();
    if (!file) return;
    current.dirty = false;
    const text = serialize(current), temporary = `${file}${STATS_CACHE_TEMPORARY_SUFFIX}`;
    try {
      await fs.promises.mkdir(paths.dirname(file), { recursive: true });
      await fs.promises.writeFile(temporary, text, "utf8");
      await fs.promises.rename(temporary, file);
      writes++;
      stats.writes++;
      lastFailure = "";
    } catch (error) {
      current.dirty = true;
      const code = error?.code || error?.name || "Error";
      if (code !== lastFailure) {
        lastFailure = code;
        logger?.warn?.("notify.stats-cache-write-failed", { error: code });
      }
    }
  }

  function save() {
    if (saveTimer !== null) { clearTimer(saveTimer); saveTimer = null; }
    const current = generation;
    const chained = (writing || Promise.resolve()).catch(() => {}).then(() => writeAsync(current));
    const tracked = chained.finally(() => { if (writing === tracked) writing = null; });
    writing = tracked;
    return tracked;
  }

  function schedule(current) {
    if (!current || disposed) return;
    current.dirty = true;
    if (saveTimer !== null) return;
    saveTimer = setTimer(() => { saveTimer = null; void save(); }, STATS_CACHE_SAVE_DELAY_MS);
  }

  function changed(current) {
    current.revision++;
    schedule(current);
  }

  function flushSync() {
    if (saveTimer !== null) { clearTimer(saveTimer); saveTimer = null; }
    const current = generation;
    if (writing || !canWrite(current) || !current.writable) return false;
    const file = cacheFile();
    if (!file) return false;
    current.dirty = false;
    const temporary = `${file}${STATS_CACHE_TEMPORARY_SUFFIX}`;
    try {
      fs.mkdirSync(paths.dirname(file), { recursive: true });
      fs.writeFileSync(temporary, serialize(current), "utf8");
      fs.renameSync(temporary, file);
      writes++;
      stats.writes++;
      return true;
    } catch (error) {
      current.dirty = true;
      logger?.warn?.("notify.stats-cache-write-failed", { error: error?.code || error?.name || "Error" });
      return false;
    }
  }

  function dispose() {
    if (disposed) return;
    flushSync();
    disposed = true;
    if (saveTimer !== null) { clearTimer(saveTimer); saveTimer = null; }
    generation = null;
    loading = null;
  }

  return {
    open,
    changed,
    schedule,
    save,
    flushSync,
    dispose,
    get current() { return generation; },
    get writing() { return Boolean(writing); },
    get timerPending() { return saveTimer !== null; },
    get stats() { return { ...stats, writes }; },
  };
}

module.exports = {
  STATS_CACHE_VERSION,
  STATS_LEGACY_CACHE_VERSION,
  STATS_CACHE_RETENTION_DAYS,
  STATS_CACHE_SAVE_DELAY_MS,
  STATS_CACHE_FILE,
  createStatsCache,
  rulesDigest,
  legacyRulesDigest,
  validRecord,
};
