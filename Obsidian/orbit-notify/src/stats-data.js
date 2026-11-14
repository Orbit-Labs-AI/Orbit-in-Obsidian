"use strict";
// Orbit Notify: statistics dashboard facade and Obsidian runtime coordinator (`V2-ARCH-02`).
// Integrates pure modules (`stats-records.js`, `stats-build.js`), pure-Git mode without
// `orbit-identity` (`V2-COMP-02`), merged Git window scans + `MessageChannel` yield +
// foreground-prioritized locking (`PERF-01`), result memoization (`PERF-13`), and v3
// cache/baseline invalidation (`NOTIFY-BUG-06`).

const { addDays, dayKey, dayRange, dayStart } = require("../../orbit-collab-core/stats");
const { yieldTurn } = require("../../orbit-collab-core/schedule");
const { digest, hiddenPath, protectedPath, archivedPath } = require("../../orbit-collab-core/markdown");
const { inStore } = require("../../orbit-collab-core/store-layout");
const { agentFolderOf, spellAs, rootNames } = require("../../orbit-collab-core/vault-paths");
const { personColor } = require("../../orbit-collab-core/person-style");
const { reviewPagePath } = require("../../orbit-collab-core/notifications");
const { decisionState } = require("../../orbit-core/collab/decisions-tally");
const { validLogin } = require("../../orbit-core/runtime/login");

const records = require("./stats-records");
const { buildStats, statsView } = require("./stats-build");

const {
  METRICS, SCORE, LINK_WEIGHTS, ACTIVE, NOTICE_KINDS, SMALL_EDIT_WORDS,
  CREATED, DELETED, PROPERTIES, TYPED, SMALL, BULK, ASSISTED, AGENT_PAGE, AGENT_KNOWN, BODY, FLAGS,
  TERMS_DAY, TERMS_RANGE, DAY_KEY, LOOKBACK_MS, pageName, num, memberIds,
  skipPage, skipFile, propertyShape, frontMatterInfo, frontMatterEnd,
  fileChange, classOf, copiesOf, dayBuilder, dayRecords, dayKeys, recordFacts,
} = records;

const CACHE_VERSION = 3;
const CACHE_DAYS = 400;
const CHUNK_DAYS = 7;
const BACK_DAYS = 371;
const MARGIN_MS = 86400000;
const SAVE_MS = 10000;
const SLICE_MS = 20;
const RANGES = [7, 30, 90, 365];
const STATS_FIELDS = ["operation", "days", "refresh", "series", "keywords"];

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

const deviceOffset = () => -new Date().getTimezoneOffset();
const deviceZone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ""; } catch { return ""; } };
const unloading = () => Object.assign(new Error("Orbit Notify is unloading."), { code: "ORBIT_STATS_STOPPED" });
const stopped = error => error?.code === "ORBIT_STATS_STOPPED" || error?.code === "ORBIT_GIT_DISPOSED" || error?.name === "AbortError";
const CACHE_FILE = ["plugins", "orbit-notify", "stats-cache", "days-v1.json"];

function shared(listeners) {
  return event => {
    for (const listener of listeners) {
      try { listener(event); } catch { /* A listener's fault stays its own. */ }
    }
  };
}

class Stats {
  statsData({ days = 30, refresh = false, onProgress } = {}) {
    if (!RANGES.includes(days)) return Promise.reject(new Error("days must be 7, 30, 90 or 365."));
    const key = `${days}:${refresh ? 1 : 0}`;
    const pending = (this.statsPending ||= new Map());
    const found = pending.get(key);
    if (found) {
      if (typeof onProgress === "function") found.listeners.add(onProgress);
      return found.run;
    }
    const entry = { listeners: new Set(typeof onProgress === "function" ? [onProgress] : []), run: null };
    entry.run = this.computeStats(days, { refresh: refresh === true, onProgress: shared(entry.listeners) })
      .finally(() => { if (pending.get(key) === entry) pending.delete(key); });
    pending.set(key, entry);
    return entry.run;
  }

  statsBackfill({ onProgress, signal } = {}) {
    const found = this.statsBackfillRun;
    if (found) {
      if (typeof onProgress === "function") found.listeners.add(onProgress);
      return found.run;
    }
    const entry = { listeners: new Set(typeof onProgress === "function" ? [onProgress] : []), run: null };
    entry.run = (async () => {
      const generation = this.statsGeneration || 0;
      const { api, git, head } = await this.statsReady();
      const cache = await this.loadStatsCache(api);
      if (generation !== (this.statsGeneration || 0) || !this.active || signal?.aborted) throw unloading();
      const today = dayKey(Date.now());
      const first = addDays(today, -(BACK_DAYS - 1));
      const index = await this.statsIndex(git, head, first, today);
      const wanted = dayRange(first, today).reverse();
      const stale = wanted.filter(day => !this.statsFresh(day, index, cache));
      const computed = await this.statsDays(stale, {
        git, head, index, onProgress: shared(entry.listeners), phase: "backfill", cache, generation, priority: "background", signal,
      });
      await this.saveStatsCache();
      return { days: wanted.filter(day => cache.days.has(day)).length, computed };
    })().finally(() => { if (this.statsBackfillRun === entry) this.statsBackfillRun = null; });
    this.statsBackfillRun = entry;
    return entry.run;
  }

  dropStats() {
    this.statsGeneration = (this.statsGeneration || 0) + 1;
    clearTimeout(this.statsSaveTimer);
    this.statsSaveTimer = null;
    const cache = this.statsCache;
    if (cache?.dirty && cache.writable) this.writeStatsCache(cache, { sync: true });
    this.statsCache = null;
    this.statsLoad = null;
    this.statsMemo?.clear?.();
    this.statsMemo = null;
    this.statsIndexMemo = null;
    this.statsPending?.clear();
    this.statsBackfillRun = null;
  }

  // Allow pure-Git mode when `orbit-identity` is absent (`V2-COMP-02`); enforce actor/diagnostics only if loaded.
  async statsReady() {
    const api = this.provider();
    const actor = api?.getActor?.() || "";
    if (api && (!actor || !this.sameIdentity(actor, api))) {
      throw new Error("Enable Orbit Identity, refresh identity and resolve diagnostics first.");
    }
    const git = await this.gitReader();
    const head = await git.head();
    if (!head) throw new Error("Team activity needs a vault that is a Git repository with commits.");
    return { api: api || null, actor, git, head };
  }

  async computeStats(days, { refresh = false, onProgress } = {}) {
    const generation = this.statsGeneration || 0;
    const gone = () => generation !== (this.statsGeneration || 0) || !this.active;
    const { api, git, head } = await this.statsReady();
    const span = this.logger?.span?.("notify.stats");
    const started = Date.now();
    const notes = [];
    const cache = await this.loadStatsCache(api);
    if (gone()) throw unloading();

    const now = Date.now();
    const today = dayKey(now);
    const journalRev = (() => { try { return api?.journal?.revision?.() ?? ""; } catch { return ""; } })();
    const memoKey = JSON.stringify([
      days, head, today, this.epoch || 0, this.statsVersion || 0,
      cache.tz, cache.epoch || 0, cache.rules || "", Boolean(api), journalRev, String(api?.build || ""),
    ]);
    if (!refresh && this.statsMemo instanceof Map && this.statsMemo.has(memoKey)) {
      const hit = this.statsMemo.get(memoKey);
      this.statsMemo.delete(memoKey);
      this.statsMemo.set(memoKey, hit);
      return hit;
    }

    const from = addDays(today, -(days - 1));
    const first = days >= 365 ? addDays(today, -(BACK_DAYS - 1)) : addDays(from, -days);
    const index = await this.statsIndex(git, head, first, today);
    const range = dayRange(from, today).reverse();
    const before = dayRange(first, addDays(from, -1)).reverse();
    // Manual refresh forces both the target range and its comparison baseline (`NOTIFY-BUG-06`).
    const stale = [
      ...range.filter(day => refresh || !this.statsFresh(day, index, cache)),
      ...before.filter(day => refresh || !this.statsFresh(day, index, cache)),
    ];
    let computed = 0;
    try {
      computed = await this.statsDays(stale, {
        git, head, index, onProgress, phase: "days",
        force: refresh ? new Set([...range, ...before]) : null,
        cache, generation, priority: "foreground",
      });
    } catch (error) {
      if (stopped(error) || gone()) throw unloading();
      notes.push("Some days could not be read from Git.");
      this.logger?.warn?.("notify.stats-days", { error: error?.name || "Error" });
    }
    if (gone()) throw unloading();
    void this.saveStatsCache();

    const members = (() => { try { return api?.getMembers?.() || []; } catch { return []; } })();
    const joinedAt = new Map();
    if (api?.list) {
      try {
        for (const item of api.list("member") || []) {
          if (validLogin(item?.id) && item.history?.[0]?.at) joinedAt.set(item.id, item.history[0].at);
        }
      } catch { /* Pure member list fallback. */ }
    }
    const roster = members.filter(member => validLogin(member?.id)).map(member => ({
      id: member.id,
      label: typeof member.label === "string" && member.label.trim() ? member.label.trim() : member.id,
      hue: personColor(member.id, members),
      ...(member.agent === true ? { agent: true } : {}),
      ...(joinedAt.has(member.id) ? { joinedAt: joinedAt.get(member.id) } : {}),
    }));

    const marks = this.statsMarks(api);
    let facts = [];
    if (api) {
      try {
        facts = this.statsFacts(api, members, now, this.statsRounds(cache, marks));
      } catch (error) {
        notes.push("Comments, decisions and tasks could not be read.");
        this.logger?.warn?.("notify.stats-facts", { error: error?.name || "Error" });
      }
    }
    let project = null;
    try {
      project = await this.statsProject(api, marks, now);
    } catch (error) {
      notes.push("Project facts could not be read.");
      this.logger?.warn?.("notify.stats-project", { error: error?.name || "Error" });
    }
    if (gone()) throw unloading();

    const result = buildStats({
      records: Object.fromEntries(cache.days),
      facts,
      roster,
      range: { days, to: today },
      now,
      marks,
      project,
      head,
      tz: cache.tz,
      note: notes.join(" "),
    });

    if (!notes.length) {
      const updatedMemoKey = JSON.stringify([
        days, head, today, this.epoch || 0, this.statsVersion || 0,
        cache.tz, cache.epoch || 0, cache.rules || "", Boolean(api), journalRev, String(api?.build || ""),
      ]);
      if (!(this.statsMemo instanceof Map)) this.statsMemo = new Map();
      if (this.statsMemo.size >= 8 && !this.statsMemo.has(updatedMemoKey)) {
        this.statsMemo.delete(this.statsMemo.keys().next().value);
      }
      this.statsMemo.set(updatedMemoKey, result);
    }
    span?.end?.({
      days, computed, stale: stale.length, cached: cache.days.size,
      facts: facts.length, series: result.series.length, ms: Date.now() - started,
    });
    return result;
  }

  async statsIndex(git, head, first, last) {
    const since = dayStart(first) - MARGIN_MS;
    const until = dayStart(addDays(last, 1)) + MARGIN_MS;
    const kept = this.statsIndexMemo;
    const reuse = kept && kept.head === head && kept.since <= since && kept.until >= until;
    const entries = reuse
      ? kept.entries.filter(entry => entry.at >= since - MARGIN_MS && entry.at <= until + MARGIN_MS)
      : await git.dayIndex({ since, until, head });
    if (!reuse) this.statsIndexMemo = { head, since, until, entries };
    const keys = dayKeys(entries), out = new Map();
    for (const day of dayRange(first, last)) out.set(day, keys.get(day) || { key: "0:", commits: 0, shas: [] });
    const oldest = entries.length ? dayKey(entries.reduce((earliest, entry) => Math.min(earliest, entry.at), Infinity)) : last;
    const before = oldest > first && !(await git.commitBefore(head, dayStart(first)).catch(() => "unknown"));
    out.history = before ? oldest : first;
    return out;
  }

  statsFresh(day, index, cache = this.statsCache) {
    const cached = cache?.days.get(day);
    return Boolean(cached && cached.key === index.get(day)?.key);
  }

  // Merge `fileEvents` + `addedFiles` scans across all chunks (`PERF-01`), then process chunks under priority lock.
  async statsDays(days, {
    git, head, index, onProgress, phase, force = null, cache,
    generation = this.statsGeneration || 0, priority = "foreground", signal = null,
  }) {
    const chunks = [], history = index.history || "", real = days.filter(day => day >= history), ends = new Map();
    const gone = () => generation !== (this.statsGeneration || 0) || !this.active || Boolean(signal?.aborted);
    let moved = null, added = [];
    if (real.length) {
      const oldestDay = real.at(-1);
      const newestEnd = addDays(real[0], 1);
      const [events, files] = await Promise.all([
        git.fileEvents({ since: dayStart(oldestDay) - LOOKBACK_MS - MARGIN_MS, until: dayStart(newestEnd) + MARGIN_MS, head }),
        git.addedFiles({ since: dayStart(oldestDay) - MARGIN_MS, until: dayStart(newestEnd) + MARGIN_MS, head }),
      ]);
      if (gone()) throw unloading();
      moved = copiesOf(events);
      added = files;
    }
    for (const day of days) {
      const last = chunks.at(-1);
      if (last && last.length < CHUNK_DAYS && addDays(last.at(-1), -1) === day) last.push(day);
      else chunks.push([day]);
    }
    let done = 0, computed = 0;
    for (const chunk of chunks) {
      if (priority === "background" && (this.statsForegroundWaiting || 0) > 0) {
        await yieldTurn();
      }
      const count = await this.statsLocked(async () => {
        if (gone()) throw unloading();
        const wanted = chunk.filter(day => force?.has(day) || !this.statsFresh(day, index, cache));
        if (wanted.length) await this.statsChunk(wanted, { git, head, index, added, moved, ends, cache, generation, signal });
        return wanted.length;
      }, { priority });
      done += chunk.length;
      computed += count;
      if (count && generation === (this.statsGeneration || 0)) {
        cache.epoch = (cache.epoch || 0) + 1;
        this.scheduleStatsSave(cache);
      }
      onProgress?.({ phase, done, total: days.length, day: chunk.at(-1) });
    }
    return computed;
  }

  statsLocked(task, { priority = "foreground" } = {}) {
    const fg = (this.statsFgQueue ||= []);
    const bg = (this.statsBgQueue ||= []);
    if (priority === "foreground") this.statsForegroundWaiting = (this.statsForegroundWaiting || 0) + 1;
    return new Promise((resolve, reject) => {
      const run = () => {
        Promise.resolve()
          .then(task)
          .then(resolve, reject)
          .finally(() => {
            if (priority === "foreground") this.statsForegroundWaiting = Math.max(0, (this.statsForegroundWaiting || 1) - 1);
            this.statsLockBusy = false;
            this.drainStatsLock();
          });
      };
      (priority === "foreground" ? fg : bg).push(run);
      this.drainStatsLock();
    });
  }

  drainStatsLock() {
    if (this.statsLockBusy) return;
    const fg = this.statsFgQueue;
    const bg = this.statsBgQueue;
    const next = fg?.length ? fg.shift() : bg?.length ? bg.shift() : null;
    if (!next) return;
    this.statsLockBusy = true;
    next();
  }

  async statsChunk(chunk, { git, head, index, added = [], moved = null, ends = new Map(), cache, generation = this.statsGeneration || 0, signal = null }) {
    const history = index.history || "";
    const inHistory = chunk.filter(day => day >= history);
    const members = (() => { try { return this.provider()?.getMembers?.() || []; } catch { return []; } })();
    let slice = Date.now();
    const gone = () => generation !== (this.statsGeneration || 0) || !this.active || Boolean(signal?.aborted);
    const pace = async () => {
      if (gone()) throw unloading();
      if (Date.now() - slice >= SLICE_MS) {
        await yieldTurn();
        slice = Date.now();
        if (gone()) throw unloading();
      }
    };
    const effectiveMoved = moved || (inHistory.length
      ? copiesOf(await git.fileEvents({ since: dayStart(inHistory.at(-1)) - LOOKBACK_MS - MARGIN_MS, until: dayStart(addDays(inHistory[0], 1)) + MARGIN_MS, head }))
      : null);
    const frontMatter = async blobs => {
      const missing = blobs.filter(blob => !ends.has(blob));
      if (missing.length) {
        const read = await git.blobs(missing);
        for (const blob of missing) {
          const found = read.get(blob);
          ends.set(blob, typeof found?.text === "string" ? frontMatterInfo(found.text) : null);
        }
      }
      return ends;
    };
    const builder = dayBuilder({
      skip: path => skipPage(path, this.app),
      skipFile: path => skipFile(path, this.app),
      moved: effectiveMoved,
      members,
      locale: "zh",
      days: new Set(inHistory),
      pace,
      frontMatter,
      subject: path => agentFolderOf(path) === null,
    });
    const shas = chunk.flatMap(day => index.get(day)?.shas || []);
    if (shas.length) await git.patchLog({ commits: shas, head }, commit => builder.add(commit));
    await builder.settle();
    builder.addFiles(added);
    for (const day of chunk) {
      cache.days.set(day, { ...builder.record(day), key: index.get(day)?.key || "0:", commits: index.get(day)?.commits || 0 });
    }
  }

  statsCacheFile() {
    try {
      const fs = require("node:fs"), paths = require("node:path"), base = this.app.vault.adapter?.getBasePath?.();
      if (typeof base !== "string" || !base || !fs.existsSync(base)) return "";
      const home = paths.join(base, ...String(this.app.vault.configDir || ".obsidian").split("/"), ...CACHE_FILE.slice(0, 2));
      return fs.existsSync(home) ? paths.join(home, ...CACHE_FILE.slice(2)) : "";
    } catch { return ""; }
  }

  statsCacheIgnored() {
    return (this.statsIgnored ||= (async () => {
      let ignored = false;
      try { ignored = await (await this.gitReader()).ignored([String(this.app.vault.configDir || ".obsidian"), ...CACHE_FILE].join("/")); } catch { ignored = false; }
      if (!ignored && this.active) this.logger?.warn?.("notify.stats-cache-not-ignored", {});
      return ignored;
    })());
  }

  statsCacheDigest(api = null) {
    const provider = api ?? (() => { try { return this.provider?.() || null; } catch { return null; } })();
    const members = (() => { try { return provider?.getMembers?.() || []; } catch { return []; } })();
    const byId = new Map();
    for (const member of members) {
      const id = String((typeof member === "string" ? member : member?.id) || "").toLowerCase();
      if (!validLogin(id)) continue;
      const prev = byId.get(id);
      const label = typeof member?.label === "string" ? member.label.trim() : "";
      byId.set(id, {
        id,
        label: prev?.label || label,
        agent: Boolean(prev?.agent || member?.agent === true),
      });
    }
    const roster = [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
    const ignoreFilters = (() => {
      try {
        const raw = this.app?.vault?.getConfig?.("userIgnoreFilters");
        return Array.isArray(raw) ? raw.map(String) : [];
      } catch { return []; }
    })();
    const roots = (() => {
      try { return [...new Set(rootNames(this.app))].sort(); } catch { return []; }
    })();
    const ignoreFn = typeof this.app?.metadataCache?.isUserIgnored === "function"
      ? String(this.app.metadataCache.isUserIgnored)
      : "";
    const scopeExcluded = (() => {
      try {
        const excluded = provider?.scope?.excludedFolders;
        return Array.isArray(excluded) ? [...new Set(excluded.map(String))].sort() : [];
      } catch { return []; }
    })();
    return digest(JSON.stringify({
      version: CACHE_VERSION,
      roster,
      exclusions: {
        ignoreFilters,
        roots,
        ignoreFn,
        scopeExcluded,
        archivePattern: "archive|archives|archived|归档",
        protectedPattern: "private|archive|archives|archived|私有|私人|归档",
        agentFolders: ["Archive", "Attachments", "Collaboration", "Guides", "Memory", "Templates", "Tools"],
        smallEditWords: SMALL_EDIT_WORDS,
        termsDay: TERMS_DAY,
      },
    }));
  }

  loadStatsCache(api = null) {
    const zone = deviceZone(), tz = deviceOffset(), key = zone ? `zone:${zone}` : `tz:${tz}`;
    const rules = this.statsCacheDigest(api);
    if (this.statsCache?.key === key && this.statsLoad) {
      return this.statsLoad.then(cache => {
        if (cache.rules !== rules) {
          cache.days.clear();
          cache.rules = rules;
          cache.dirty = true;
          cache.epoch++;
        }
        return cache;
      });
    }
    const cache = this.statsCache = { key, zone, tz, rules, days: new Map(), dirty: false, writable: false, epoch: 1 };
    return (this.statsLoad = (async () => {
      const file = this.statsCacheFile();
      if (!file || !(cache.writable = await this.statsCacheIgnored())) return cache;
      try {
        const value = JSON.parse(await require("node:fs").promises.readFile(file, "utf8"));
        if (
          value?.version === CACHE_VERSION
          && (zone ? value.zone === zone : value.tz === tz)
          && typeof value.rules === "string"
          && value.rules === cache.rules
          && value.days && typeof value.days === "object"
        ) {
          for (const [day, record] of Object.entries(value.days)) {
            if (validRecord(day, record) && !cache.days.has(day)) cache.days.set(day, record);
          }
          cache.epoch++;
        } else {
          cache.dirty = true;
        }
      } catch (error) {
        if (error?.code !== "ENOENT") {
          cache.dirty = true;
          this.logger?.warn?.("notify.stats-cache-ignored", { error: error?.code || error?.name || "Error" });
        }
      }
      return cache;
    })());
  }

  scheduleStatsSave(cache = this.statsCache) {
    if (!cache) return;
    cache.dirty = true;
    if (this.statsSaveTimer) return;
    this.statsSaveTimer = setTimeout(() => { this.statsSaveTimer = null; void this.saveStatsCache(); }, SAVE_MS);
  }

  saveStatsCache() {
    clearTimeout(this.statsSaveTimer);
    this.statsSaveTimer = null;
    const cache = this.statsCache;
    return (this.statsSaving = (this.statsSaving || Promise.resolve()).catch(() => {}).then(() => this.writeStatsCache(cache)));
  }

  async writeStatsCache(cache, { sync = false } = {}) {
    const file = cache?.writable && cache.dirty ? this.statsCacheFile() : "";
    if (!file) return;
    const oldest = addDays(dayKey(Date.now()), -(CACHE_DAYS - 1));
    for (const day of [...cache.days.keys()]) if (day < oldest) cache.days.delete(day);
    cache.dirty = false;
    const order = (this.statsWrites = (this.statsWrites || 0) + 1);
    const temporary = `${file}.${Date.now().toString(36)}-${order}.tmp`;
    try {
      const fs = require("node:fs"), paths = require("node:path");
      const text = JSON.stringify({
        version: CACHE_VERSION,
        tz: cache.tz,
        zone: cache.zone,
        rules: cache.rules || this.statsCacheDigest(),
        days: Object.fromEntries([...cache.days].sort((a, b) => (a[0] < b[0] ? -1 : 1))),
      });
      if (sync) { fs.mkdirSync(paths.dirname(file), { recursive: true }); fs.writeFileSync(temporary, text, "utf8"); }
      else { await fs.promises.mkdir(paths.dirname(file), { recursive: true }); await fs.promises.writeFile(temporary, text, "utf8"); }
      if (order < (this.statsWritten || 0)) { try { fs.rmSync(temporary, { force: true }); } catch { /* Left for the next write. */ } return; }
      if (sync) fs.renameSync(temporary, file); else await fs.promises.rename(temporary, file);
      this.statsWritten = order;
      this.statsCacheFailure = "";
    } catch (error) {
      cache.dirty = true;
      const code = error?.code || error?.name || "Error";
      if (code !== this.statsCacheFailure) {
        this.statsCacheFailure = code;
        this.logger?.warn?.("notify.stats-cache-write-failed", { error: code });
      }
    }
  }

  statsRounds(cache, marks) {
    const changes = new Map(), known = [...cache.days.keys()].sort()[0];
    for (const record of cache.days.values()) {
      for (const [path, at, round] of record.rounds || []) {
        const place = marks.place(path);
        if (!changes.has(place)) changes.set(place, []);
        changes.get(place).push([at, round]);
      }
    }
    for (const list of changes.values()) list.sort((a, b) => a[0] - b[0]);
    const from = known ? dayStart(known) : Infinity;
    return (path, at) => {
      if (!(at >= from)) return 0;
      let round = 1;
      for (const [time, value] of changes.get(marks.place(path)) || []) { if (time > at) break; round = value; }
      return round;
    };
  }

  statsFacts(api, members, now = Date.now(), roundOf = () => 0) {
    if (typeof api?.list !== "function") throw new Error("Identity's records are unavailable.");
    const list = kind => api.list(kind) || [];
    const comments = list("comment"), decisions = list("decision"), ballots = list("ballot"), tasks = list("task");
    const team = (() => { try { return api.team?.() || null; } catch { return null; } })();
    const byDecision = new Map();
    for (const ballot of ballots) {
      const id = ballot.values?.decisionId || String(ballot.id).split("--")[0];
      if (!byDecision.has(id)) byDecision.set(id, []);
      byDecision.get(id).push(ballot);
    }
    const roots = new Map(comments.map(record => [record.id, record]));
    const topic = id => {
      let path = "";
      try { path = api.comments?.location?.(id)?.path || ""; } catch { path = ""; }
      if (!path) path = roots.get(id)?.values?.anchor?.path || "";
      if (path) { try { const moved = api.moves?.resolve?.(path); if (typeof moved === "string" && moved) path = moved; } catch { /* The path as stored. */ } }
      return !path || !(hiddenPath(path) || protectedPath(path) || archivedPath(path, this.app) || inStore(path));
    };
    const review = path => {
      try {
        const page = /\.md$/i.test(path) ? path : `${path}.md`;
        let found = api.reviews?.get?.(page) || null;
        if (!found) { const moved = api.moves?.resolve?.(page); if (typeof moved === "string" && moved) found = api.reviews?.get?.(moved) || null; }
        return found;
      } catch { return null; }
    };
    const ended = decision => {
      try { const state = decisionState(decision, byDecision.get(decision.id) || [], { team, now }); return state?.phase === "ended" ? Date.parse(state.deadline || "") || 0 : 0; }
      catch { return 0; }
    };
    return recordFacts({ comments, decisions, ballots, tasks }, { reviewPath: reviewPagePath, review, roundOf, ended, members, now, topic });
  }

  statsMarks(api) {
    const vault = this.app.vault, cache = this.app.metadataCache, fronts = new Map(), names = rootNames(this.app);
    const front = path => {
      if (!fronts.has(path)) {
        let value = null;
        try {
          let file = vault.getAbstractFileByPath(path);
          if (!file) { const moved = api?.moves?.resolve?.(path); if (typeof moved === "string" && moved) file = vault.getAbstractFileByPath(moved); }
          value = file ? cache.getFileCache(file)?.frontmatter || null : null;
        } catch { value = null; }
        fronts.set(path, value);
      }
      return fronts.get(path);
    };
    const place = path => {
      let found = null;
      try { found = vault.getAbstractFileByPath(path) ? path : api?.moves?.resolve?.(path) || null; } catch { found = null; }
      return spellAs(typeof found === "string" && found ? found : path, names);
    };
    return {
      agentPage: path => agentFolderOf(path) !== null || front(path)?.origin === "agent",
      kept: path => ["personal-tasks", "personal-board"].includes(front(path)?.orbit_kind),
      place,
    };
  }

  async statsProject(api, marks, now = Date.now()) {
    const list = kind => { try { return api?.list?.(kind) || []; } catch { return []; } };
    const clean = record => record && !record.archived && !record.values?.archived && !Object.keys(record.conflicts || {}).length;
    const tasks = list("task").filter(clean), byStatus = {}, today = dayKey(now);
    for (const task of tasks) {
      const status = typeof task.values?.status === "string" && task.values.status ? task.values.status : "todo";
      byStatus[status] = (byStatus[status] || 0) + 1;
    }
    const done = byStatus.done || 0, canceled = byStatus.canceled || 0;
    const overdue = tasks.filter(task => !["done", "canceled"].includes(task.values?.status) && /^\d{4}-\d\d-\d\d/.test(String(task.values?.due || "")) && String(task.values.due).slice(0, 10) < today).length;
    let waiting = 0;
    try { waiting = (api?.reviews?.list?.() || []).filter(item => item?.state === "pending" || item?.state === "revised").length; } catch { waiting = 0; }
    const team = (() => { try { return api?.team?.() || null; } catch { return null; } })(), ballots = list("ballot");
    const open = list("decision").filter(decision => clean(decision) && decision.values?.status === "open" && !reviewPagePath(decision.values)).filter(decision => {
      try { return decisionState(decision, ballots.filter(ballot => ballot.values?.decisionId === decision.id || String(ballot.id).startsWith(`${decision.id}--`)), { team, now })?.phase === "voting"; }
      catch { return true; }
    }).length;
    let release = null;
    try {
      for (const record of await this.releases()) {
        const at = Date.parse(record.at);
        if (Number.isFinite(at) && (!release || at > release.time)) release = { title: record.title, at: record.at, time: at };
      }
    } catch { release = null; }
    let pages = 0;
    try { pages = this.app.vault.getMarkdownFiles().filter(file => !skipPage(file.path, this.app) && !marks.kept(file.path)).length; } catch { pages = 0; }
    return {
      build: typeof api?.build === "string" ? api.build : "",
      pages,
      tasks: {
        total: tasks.length,
        open: tasks.length - done - canceled,
        done,
        canceled,
        byStatus,
        overdue,
      },
      reviews: { waiting },
      decisions: { open },
      release: release ? { title: release.title, at: release.at } : null,
    };
  }

  async statsRequest(input) {
    const unknown = Object.keys(input).filter(key => !STATS_FIELDS.includes(key));
    if (unknown.length) throw new Error(`Unknown notify.stats fields: ${unknown.join(", ")}.`);
    const days = input.days === undefined ? 30 : input.days;
    if (!RANGES.includes(days)) throw new Error("days must be 7, 30, 90 or 365.");
    if (input.refresh !== undefined && typeof input.refresh !== "boolean") throw new Error("refresh must be true or false.");
    if (input.keywords !== undefined && typeof input.keywords !== "boolean") throw new Error("keywords must be true or false.");
    if (input.series !== undefined && (typeof input.series !== "string" || (input.series !== "" && !validLogin(input.series)))) throw new Error("series must be a member's login.");
    const result = await this.statsData({ days, refresh: input.refresh === true });
    return statsView(result, { series: input.series === undefined ? null : input.series, keywords: input.keywords !== false });
  }
}

module.exports = {
  METRICS, SCORE, LINK_WEIGHTS, ACTIVE, NOTICE_KINDS, SMALL_EDIT_WORDS,
  CREATED, DELETED, PROPERTIES, TYPED, SMALL, BULK, ASSISTED, AGENT_PAGE, AGENT_KNOWN, BODY, FLAGS,
  TERMS_DAY, TERMS_RANGE, LOOKBACK_MS, CACHE_VERSION,
  skipPage, skipFile, propertyShape, frontMatterInfo, frontMatterEnd,
  fileChange, classOf, copiesOf, dayBuilder, dayRecords, dayKeys, recordFacts,
  buildStats, statsView, Stats,
};
