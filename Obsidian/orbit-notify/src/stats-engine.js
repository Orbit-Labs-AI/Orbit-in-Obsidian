"use strict";

const { addDays, dayKey, dayRange, dayStart } = require("../../orbit-collab-core/stats");
const { yieldTurn } = require("../../orbit-collab-core/schedule");
const { digest, hiddenPath, protectedPath, archivedPath } = require("../../orbit-collab-core/markdown");
const { inStore } = require("../../orbit-collab-core/store-layout");
const { agentFolderOf, spellAs, rootNames } = require("../../orbit-collab-core/vault-paths");
const { personColor } = require("../../orbit-collab-core/person-style");
const { reviewPagePath } = require("../../orbit-collab-core/notifications");
const { agentAuthored } = require("../../orbit-collab-core/document-metadata");
const { boardKindOf } = require("../../orbit-collab-core/properties");
const { decisionState } = require("../../orbit-core/collab/decisions-tally");
const { validLogin } = require("../../orbit-core/runtime/login");
const { LOOKBACK_MS, skipPage, skipFile, frontMatterInfo, copiesOf, dayBuilder, recordFacts } = require("./stats-records");
const { buildStats } = require("./stats-build");
const { createStatsCache } = require("./stats-cache");
const { STATS_GIT_WINDOW_MARGIN_MS } = require("./stats-index");
const { createStatsLock, abortReason, stoppedError, isPreempted, STATS_STOPPED_CODE } = require("./stats-lock");

const STATS_RANGES = Object.freeze([7, 30, 90, 365]);
const STATS_CHUNK_DAYS = 7;
const STATS_HEATMAP_DAYS = 371;
const STATS_SLICE_MS = 20;
const STATS_PARTIAL_INTERVAL_MS = 250;
const STATS_PARTIAL_BUILD_FACTOR = 4;
const STATS_IDENTITY_WAIT_MS = 3000;
const STATS_FRONT_MATTER_CACHE_ENTRIES = 10000;
const STATS_READ_IDLE_DEADLINE_MS = 60000;
const STATS_TIMEOUT_CODE = "ORBIT_STATS_TIMEOUT";
const STATS_IDENTITY_MILESTONE = "identity:journal";
const STATS_IDENTITY_SIGNALS = Object.freeze(["identity:actor", "identity:workspace", "identity:reminders"]);
const STATS_READ_FAILED_CODE = "ORBIT_STATS_READ_FAILED";
const STARTUP_REGISTRY_KEY = Symbol.for("orbit.startup.v1");
const STATS_GIT_DISPOSED_CODE = "ORBIT_GIT_DISPOSED";

const DAYS_NOTE = "Some days could not be read from Git.";
const FACTS_NOTE = "Comments, decisions and tasks could not be read.";
const PROJECT_NOTE = "Project facts could not be read.";
const IDENTITY_NOTE = "Comments, decisions and tasks follow once Orbit Identity has started.";
const READ_FAILED = "Statistics could not be read from Git.";
const IDENTITY_REQUIRED = "Enable Orbit Identity, refresh identity and resolve diagnostics first.";
const NO_REPOSITORY = "Team activity needs a vault that is a Git repository with commits.";
const PUBLIC_MESSAGES = new Set([
  READ_FAILED, IDENTITY_REQUIRED, NO_REPOSITORY, "Orbit Notify is unloading.", "Git activity needs a desktop vault folder.", "days must be 7, 30, 90 or 365.",
]);

const safely = (read, fallback) => { try { return read(); } catch { return fallback; } };

function chunksOf(days) {
  const chunks = [];
  for (const day of days) {
    const last = chunks.at(-1);
    if (last && last.length < STATS_CHUNK_DAYS && addDays(last.at(-1), -1) === day) last.push(day);
    else chunks.push([day]);
  }
  return chunks;
}

function rosterSignature(members) {
  return digest(JSON.stringify((members || [])
    .filter(member => validLogin(member?.id))
    .map(member => [member.id, typeof member.label === "string" ? member.label : "", member.agent === true, Array.isArray(member.aliases) ? member.aliases : [], typeof member.alias === "string" ? member.alias : ""])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))));
}

function raceAbort(promise, signal) {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(abortReason(signal));
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(abortReason(signal));
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      value => { signal.removeEventListener?.("abort", onAbort); resolve(value); },
      error => { signal.removeEventListener?.("abort", onAbort); reject(error); },
    );
  });
}

class StatsEngine {
  constructor(host, {
    now = () => Date.now(),
    setTimer = (callback, ms) => setTimeout(callback, ms),
    clearTimer = handle => clearTimeout(handle),
    yieldTo = yieldTurn,
    scheduler = null,
    fs, paths,
  } = {}) {
    this.host = host;
    this.now = now;
    this.setTimer = setTimer;
    this.clearTimer = clearTimer;
    this.yieldTo = yieldTo;
    this.schedulerOverride = scheduler;
    this.cache = createStatsCache({
      app: host.app, gitReader: () => this.host.gitReader(), logger: host.logger, now, setTimer, clearTimer,
      ...(fs ? { fs } : {}), ...(paths ? { paths } : {}),
    });
    this.lock = createStatsLock();
    this.runs = new Map();
    this.backfills = new Map();
    this.memo = new Map();
    this.frontMatters = new Map();
    this.waits = new Set();
    this.disposed = false;
    this.counters = { computes: 0, builds: 0, partials: 0, chunks: 0, memoHits: 0 };
  }

  load({ days = 30, refresh = false, onProgress, signal } = {}) {
    if (!STATS_RANGES.includes(days)) return Promise.reject(new Error("days must be 7, 30, 90 or 365."));
    if (this.disposed) return Promise.reject(stoppedError());
    const key = `${days}:${refresh === true ? 1 : 0}`;
    let run = this.runs.get(key);
    if (!run || run.settled || run.controller.signal.aborted) {
      run = this.start(this.runs, key, (runSignal, report) => this.compute({ days, refresh: refresh === true, signal: runSignal, report }));
    }
    return this.join(run, { onProgress, signal });
  }

  backfill({ onProgress, signal } = {}) {
    if (this.disposed) return Promise.reject(stoppedError());
    let run = this.backfills.get("backfill");
    if (!run || run.settled || run.controller.signal.aborted) {
      run = this.start(this.backfills, "backfill", (runSignal, report) => this.fill({ signal: runSignal, report }));
    }
    return this.join(run, { onProgress, signal });
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const wait of [...this.waits]) wait();
    this.waits.clear();
    for (const run of [...this.runs.values(), ...this.backfills.values()]) {
      if (!run.controller.signal.aborted) run.controller.abort(stoppedError());
      this.finish(run, { error: stoppedError() });
    }
    this.lock.dispose();
    this.cache.dispose();
    this.memo.clear();
    this.frontMatters.clear();
  }

  start(map, key, work) {
    const run = { callers: new Set(), controller: new AbortController(), settled: false, map, key, deadline: null };
    map.set(key, run);
    this.armDeadline(run);
    const report = event => { this.armDeadline(run); this.report(run, event); };
    Promise.resolve()
      .then(() => work(run.controller.signal, report))
      .then(value => this.finish(run, { value }), error => this.finish(run, { error }));
    return run;
  }

  armDeadline(run) {
    if (run.deadline !== null) this.clearTimer(run.deadline);
    run.deadline = null;
    if (run.settled || this.disposed) return;
    run.deadline = this.setTimer(() => {
      run.deadline = null;
      if (run.settled || run.controller.signal.aborted) return;
      const error = Object.assign(new Error(READ_FAILED), { code: STATS_TIMEOUT_CODE });
      this.host.logger?.warn?.("notify.stats-timeout", { run: String(run.key) });
      run.controller.abort(error);
      this.finish(run, { error });
    }, STATS_READ_IDLE_DEADLINE_MS);
  }

  join(run, { onProgress, signal } = {}) {
    if (signal?.aborted) return Promise.reject(abortReason(signal));
    return new Promise((resolve, reject) => {
      const caller = { onProgress: typeof onProgress === "function" ? onProgress : null, resolve, reject, detach: () => {} };
      run.callers.add(caller);
      if (signal && typeof signal.addEventListener === "function") {
        const onAbort = () => {
          if (!run.callers.delete(caller)) return;
          caller.detach();
          reject(abortReason(signal));
          if (!run.callers.size && !run.settled) run.controller.abort(abortReason(signal));
        };
        signal.addEventListener("abort", onAbort, { once: true });
        caller.detach = () => { caller.detach = () => {}; signal.removeEventListener?.("abort", onAbort); };
      }
    });
  }

  report(run, event) {
    if (run.settled || this.disposed) return;
    for (const caller of [...run.callers]) {
      if (!caller.onProgress) continue;
      try { caller.onProgress(event); }
      catch (error) { this.host.logger?.warn?.("notify.stats-progress", { error: error?.name || "Error" }); }
    }
  }

  finish(run, outcome) {
    if (run.settled) return;
    run.settled = true;
    if (run.deadline !== null) { this.clearTimer(run.deadline); run.deadline = null; }
    if (run.map?.get(run.key) === run) run.map.delete(run.key);
    const callers = [...run.callers];
    run.callers.clear();
    for (const caller of callers) {
      caller.detach();
      if (Object.hasOwn(outcome, "error")) caller.reject(outcome.error);
      else caller.resolve(outcome.value);
    }
  }

  stopped(signal) {
    return this.disposed || !this.host.active || Boolean(signal?.aborted);
  }

  stopError(error, signal) {
    if (signal?.aborted) return abortReason(signal);
    if (this.disposed || !this.host.active) return stoppedError();
    if (error?.name === "AbortError" || error?.code === STATS_STOPPED_CODE) return error;
    return null;
  }

  publicError(error, signal) {
    const stop = this.stopError(error, signal);
    if (stop) return stop;
    if (error instanceof Error && PUBLIC_MESSAGES.has(error.message)) return error;
    return Object.assign(new Error(READ_FAILED), { code: STATS_READ_FAILED_CODE, cause: error });
  }

  checkAborted(signal) {
    if (this.stopped(signal)) throw this.stopError(null, signal) || stoppedError();
  }

  scheduler() {
    return this.schedulerOverride || safely(() => this.host.app?.[STARTUP_REGISTRY_KEY] || null, null);
  }

  identityState(api, { waited = false } = {}) {
    if (!api) return "absent";
    const scheduler = this.scheduler();
    if (safely(() => scheduler?.reached?.(STATS_IDENTITY_MILESTONE) === true, false)) return "ready";
    const signals = STATS_IDENTITY_SIGNALS.some(name => safely(() => scheduler?.reached?.(name) === true, false));
    if (!signals && safely(() => api.getActor?.() || "", "")) return "ready";
    return waited ? "starting" : "waiting";
  }

  waitForIdentity(signal) {
    const scheduler = this.scheduler();
    return new Promise(resolve => {
      let done = false, timer = null;
      const end = () => {
        if (done) return;
        done = true;
        if (timer !== null) this.clearTimer(timer);
        signal?.removeEventListener?.("abort", end);
        this.waits.delete(end);
        resolve();
      };
      this.waits.add(end);
      timer = this.setTimer(end, STATS_IDENTITY_WAIT_MS);
      signal?.addEventListener?.("abort", end, { once: true });
      Promise.resolve(safely(() => scheduler?.when?.(STATS_IDENTITY_MILESTONE, { waitMs: STATS_IDENTITY_WAIT_MS }), null)).then(end, end);
    });
  }

  async ready({ signal, report, waitForIdentity = true } = {}) {
    this.checkAborted(signal);
    let api = safely(() => this.host.provider?.() || null, null);
    let identity = this.identityState(api);
    if (identity === "waiting") {
      if (waitForIdentity) {
        report?.({ phase: "identity" });
        await this.waitForIdentity(signal);
        this.checkAborted(signal);
        api = safely(() => this.host.provider?.() || null, null);
      }
      identity = this.identityState(api, { waited: true });
    }
    const actor = safely(() => api?.getActor?.() || "", "");
    if (api && actor && typeof this.host.sameIdentity === "function" && !this.host.sameIdentity(actor, api)) throw new Error(IDENTITY_REQUIRED);
    const git = await raceAbort(Promise.resolve(this.host.gitReader()), signal);
    const head = await raceAbort(git.head(), signal);
    if (!head) throw new Error(NO_REPOSITORY);
    this.checkAborted(signal);
    return { api, actor, identity, git, head };
  }

  members(api) {
    const members = safely(() => api?.getMembers?.(), null);
    return Array.isArray(members) ? members : [];
  }

  roster(api, members) {
    const joinedAt = new Map();
    for (const item of safely(() => api?.list?.("member") || [], [])) {
      if (validLogin(item?.id) && item.history?.[0]?.at) joinedAt.set(item.id, item.history[0].at);
    }
    return members.filter(member => validLogin(member?.id)).map(member => {
      const aliases = [...(Array.isArray(member.aliases) ? member.aliases : []), ...(typeof member.alias === "string" ? [member.alias] : [])].filter(alias => typeof alias === "string" && alias);
      return {
        id: member.id,
        label: typeof member.label === "string" && member.label.trim() ? member.label.trim() : member.id,
        hue: personColor(member.id, members),
        ...(member.agent === true ? { agent: true } : {}),
        ...(joinedAt.has(member.id) ? { joinedAt: joinedAt.get(member.id) } : {}),
        ...(aliases.length ? { aliases } : {}),
      };
    });
  }

  fresh(generation, day) {
    const entry = generation.index.entry(day), record = generation.days.get(day);
    return Boolean(entry && record && record.key === entry.key);
  }

  context(ready, days, today) {
    const { api, identity } = ready;
    const members = this.members(api);
    const rosterKey = rosterSignature(members);
    const factsKey = JSON.stringify([
      identity, this.host.epoch || 0, this.host.statsVersion || 0,
      safely(() => String(api?.journalRevision?.() ?? ""), ""),
      safely(() => String(api?.workspace?.recordsRevision ?? ""), ""),
      rosterKey, Boolean(api), String(api?.build || ""),
    ]);
    return { days, today, members, factsKey, rosterKey };
  }

  memoKey(context, generation) {
    return JSON.stringify([context.days, context.today, generation.serial, generation.rules, generation.revision, context.factsKey]);
  }

  async compute(options) {
    try {
      return await this.computeOnce(options);
    } catch (error) {
      if (error?.code !== STATS_GIT_DISPOSED_CODE || this.stopped(options.signal)) throw this.publicError(error, options.signal);
    }
    try {
      return await this.computeOnce(options);
    } catch (error) {
      if (error?.code === STATS_GIT_DISPOSED_CODE && !this.stopped(options.signal)) {
        this.host.logger?.warn?.("notify.stats-failed", { phase: "git", error: error?.name || "Error", code: error.code });
      }
      throw this.publicError(error, options.signal);
    }
  }

  async computeOnce({ days, refresh, signal, report }) {
    this.counters.computes++;
    const startedAt = this.now();
    const outcome = { days, refresh, ok: false, phase: "identity", computed: 0, stale: 0, identity: "" };
    const span = this.host.logger?.span?.("notify.stats", { days, refresh });
    let stop = null;
    try {
      const ready = await this.ready({ signal, report });
      outcome.identity = ready.identity;
      outcome.phase = "cache";
      const generation = await this.cache.open({ identity: ready.identity, members: () => this.members(ready.api) });
      this.checkAborted(signal);
      const today = dayKey(this.now());
      const from = addDays(today, -(days - 1));
      const first = days >= 365 ? addDays(today, -(STATS_HEATMAP_DAYS - 1)) : addDays(from, -days);
      const range = dayRange(from, today).reverse();
      const baseline = dayRange(first, addDays(from, -1)).reverse();
      const notes = [];
      outcome.phase = "index";
      report({ phase: "index" });
      let indexed = true;
      try {
        await raceAbort(generation.index.cover(ready.git, ready.head, first, { signal }), signal);
      } catch (error) {
        if (this.stopError(error, signal)) throw error;
        if (error?.code === STATS_GIT_DISPOSED_CODE) throw error;
        indexed = false;
        notes.push(DAYS_NOTE);
        this.host.logger?.warn?.("notify.stats-index", { error: error?.name || "Error" });
      }
      const stale = indexed ? [...range, ...baseline].filter(day => refresh || !this.fresh(generation, day)) : [];
      outcome.stale = stale.length;
      const context = this.context(ready, days, today);
      if (!refresh && indexed && !stale.length) {
        const hit = this.memo.get(days);
        if (hit && hit.key === this.memoKey(context, generation)) {
          this.counters.memoHits++;
          outcome.ok = true;
          outcome.phase = "memo";
          return hit.result;
        }
      }
      outcome.phase = "days";
      const shared = { ready, generation, context, days, today, notes: [...notes], signal, facts: null };
      let lastPartialAt = startedAt, lastBuildMs = 0;
      const emitPartial = async (done, total) => {
        const builtAt = this.now();
        const partial = await this.assemble({ ...shared, partial: true });
        lastBuildMs = this.now() - builtAt;
        lastPartialAt = this.now();
        this.counters.partials++;
        report({ phase: "days", done, total, partial });
      };
      if (stale.length && !this.memo.has(days) && range.some(day => generation.days.has(day))) await emitPartial(0, stale.length);
      try {
        outcome.computed = await this.days(stale, {
          ready, generation, priority: "foreground", force: refresh, signal,
          onChunk: async (done, total, chunk, remaining) => {
            report({ phase: "days", done, total, day: chunk.at(-1) });
            const wait = Math.max(STATS_PARTIAL_INTERVAL_MS, lastBuildMs * STATS_PARTIAL_BUILD_FACTOR);
            if (remaining > 0 && this.now() - lastPartialAt >= wait) await emitPartial(done, total);
          },
        });
      } catch (error) {
        if (this.stopError(error, signal)) throw error;
        if (error?.code === STATS_GIT_DISPOSED_CODE) throw error;
        notes.push(DAYS_NOTE);
        this.host.logger?.warn?.("notify.stats-days", { error: error?.name || "Error" });
      }
      this.checkAborted(signal);
      outcome.phase = "facts";
      report({ phase: "facts" });
      const result = await this.assemble({ ...shared, notes, facts: null, partial: false, report });
      this.checkAborted(signal);
      if (!result.coverage?.note) this.memo.set(days, { key: this.memoKey(context, generation), result });
      outcome.ok = true;
      outcome.phase = "done";
      return result;
    } catch (error) {
      stop = this.stopError(error, signal);
      outcome.error = error?.code || error?.name || "Error";
      if (!stop && error?.code !== STATS_GIT_DISPOSED_CODE) this.host.logger?.warn?.("notify.stats-failed", { phase: outcome.phase, error: error?.name || "Error", code: error?.code ?? null });
      throw stop || error;
    } finally {
      span?.end?.({ ...outcome, stopped: Boolean(stop), ms: this.now() - startedAt, cached: this.cache.current?.days.size || 0 });
    }
  }

  async fill({ signal, report }) {
    const startedAt = this.now();
    const outcome = { ok: false, phase: "identity", computed: 0, stale: 0 };
    const span = this.host.logger?.span?.("notify.stats-backfill", {});
    let stop = null;
    try {
      const ready = await this.ready({ signal, report, waitForIdentity: false });
      outcome.phase = "cache";
      const generation = await this.cache.open({ identity: ready.identity, members: () => this.members(ready.api) });
      const today = dayKey(this.now()), first = addDays(today, -(STATS_HEATMAP_DAYS - 1));
      outcome.phase = "index";
      await raceAbort(generation.index.cover(ready.git, ready.head, first, { signal }), signal);
      const wanted = dayRange(first, today).reverse();
      const stale = wanted.filter(day => !this.fresh(generation, day));
      outcome.stale = stale.length;
      outcome.phase = "days";
      outcome.computed = await this.days(stale, {
        ready, generation, priority: "background", signal,
        onChunk: (done, total, chunk) => report({ phase: "backfill", done, total, day: chunk.at(-1) }),
      });
      if (outcome.computed) await this.cache.save();
      outcome.ok = true;
      return { days: wanted.filter(day => generation.days.has(day)).length, computed: outcome.computed };
    } catch (error) {
      stop = this.stopError(error, signal);
      outcome.error = error?.code || error?.name || "Error";
      if (!stop) this.host.logger?.warn?.("notify.stats-failed", { phase: `backfill-${outcome.phase}`, error: error?.name || "Error", code: error?.code ?? null });
      throw this.publicError(error, signal);
    } finally {
      span?.end?.({ ...outcome, stopped: Boolean(stop), ms: this.now() - startedAt });
    }
  }

  async days(list, { ready, generation, priority = "foreground", force = false, signal = null, onChunk = null }) {
    if (!list.length) return 0;
    const { git, head } = ready, index = generation.index;
    await raceAbort(index.shasFor(git, head, list, { signal }), signal);
    const history = index.history || "";
    const real = list.filter(day => day >= history).sort();
    let moved = null;
    const addedByDay = new Map();
    if (real.length) {
      const oldest = real[0], newestEnd = addDays(real.at(-1), 1);
      const [events, files] = await raceAbort(Promise.all([
        git.fileEvents({ since: dayStart(oldest) - LOOKBACK_MS - STATS_GIT_WINDOW_MARGIN_MS, until: dayStart(newestEnd) + STATS_GIT_WINDOW_MARGIN_MS, head, signal }),
        git.addedFiles({ since: dayStart(oldest) - STATS_GIT_WINDOW_MARGIN_MS, until: dayStart(newestEnd) + STATS_GIT_WINDOW_MARGIN_MS, head }),
      ]), signal);
      moved = copiesOf(events);
      for (const commit of files || []) {
        if (!(commit?.at > 0)) continue;
        const day = dayKey(commit.at);
        if (!addedByDay.has(day)) addedByDay.set(day, []);
        addedByDay.get(day).push(commit);
      }
    }
    const chunks = chunksOf(list), ends = this.frontMatters;
    let done = 0, computed = 0;
    const release = priority === "foreground" ? this.lock.reserve() : () => {};
    try {
      for (let at = 0; at < chunks.length; at++) {
        const chunk = chunks[at];
        for (;;) {
          try {
            computed += await this.lock.run(lockSignal => this.chunk(chunk, { ready, generation, force, moved, addedByDay, ends, signal: lockSignal }), { priority, signal });
            break;
          } catch (error) {
            if (isPreempted(error) && !this.stopped(signal)) continue;
            throw error;
          }
        }
        done += chunk.length;
        if (onChunk) await onChunk(done, list.length, chunk, chunks.length - at - 1);
      }
    } finally {
      release();
    }
    return computed;
  }

  async chunk(days, { ready, generation, force = false, moved = null, addedByDay = new Map(), ends = new Map(), signal = null }) {
    const { git, head } = ready, index = generation.index;
    const entries = new Map();
    for (const day of days) {
      if (!force && this.fresh(generation, day)) continue;
      const entry = index.entry(day);
      if (entry && Array.isArray(entry.shas)) entries.set(day, entry);
    }
    if (!entries.size) return 0;
    const wanted = [...entries.keys()];
    const history = index.history || "";
    const inHistory = wanted.filter(day => day >= history);
    let slice = this.now();
    const pace = async () => {
      this.checkAborted(signal);
      if (this.now() - slice >= STATS_SLICE_MS) {
        await this.yieldTo();
        slice = this.now();
        this.checkAborted(signal);
      }
    };
    const frontMatter = async blobs => {
      const missing = blobs.filter(blob => !ends.has(blob));
      const out = new Map();
      if (missing.length) {
        const read = await raceAbort(git.blobs(missing, { signal }), signal);
        for (const blob of missing) {
          const found = read.get(blob);
          const info = typeof found?.text === "string" ? frontMatterInfo(found.text) : null;
          out.set(blob, info);
          if (found && !found.missing) ends.set(blob, info);
        }
        while (ends.size > STATS_FRONT_MATTER_CACHE_ENTRIES) ends.delete(ends.keys().next().value);
      }
      for (const blob of blobs) {
        if (out.has(blob) || !ends.has(blob)) continue;
        const info = ends.get(blob);
        ends.delete(blob);
        ends.set(blob, info);
        out.set(blob, info);
      }
      return out;
    };
    const builder = dayBuilder({
      skip: path => skipPage(path, this.host.app),
      skipFile: path => skipFile(path, this.host.app),
      moved,
      locale: "zh",
      days: new Set(inHistory),
      pace,
      frontMatter,
      subject: path => agentFolderOf(path) === null,
    });
    const shas = wanted.flatMap(day => entries.get(day).shas);
    if (shas.length) await raceAbort(git.patchLog({ commits: shas, head, signal }, commit => builder.add(commit)), signal);
    await builder.settle();
    builder.addFiles(inHistory.flatMap(day => addedByDay.get(day) || []));
    this.checkAborted(signal);
    for (const day of wanted) {
      const entry = entries.get(day);
      generation.days.set(day, { ...builder.record(day), key: entry.key, commits: entry.commits });
    }
    this.counters.chunks++;
    this.cache.changed(generation);
    return wanted.length;
  }

  async assemble({ ready, generation, context, days, today, notes, signal, partial = false, report = null }) {
    const { api, identity, head } = ready;
    const now = this.now();
    const members = context.members;
    const roster = this.roster(api, members);
    const marks = this.marks(api);
    const own = [...notes];
    const states = api && identity === "ready" ? this.decisionStates(api, now) : null;
    let facts = [];
    if (api && identity === "ready") {
      try {
        facts = this.facts(api, members, now, this.rounds(generation, marks), states);
      } catch (error) {
        own.push(FACTS_NOTE);
        if (!partial) this.host.logger?.warn?.("notify.stats-facts", { error: error?.name || "Error" });
      }
    } else if (api) {
      own.push(IDENTITY_NOTE);
    }
    let project = null;
    try {
      project = await this.project(api && identity === "ready" ? api : null, marks, now, states, String(api?.build || ""));
    } catch (error) {
      own.push(PROJECT_NOTE);
      if (!partial) this.host.logger?.warn?.("notify.stats-project", { error: error?.name || "Error" });
    }
    this.checkAborted(signal);
    if (!partial) report?.({ phase: "build" });
    this.counters.builds++;
    return buildStats({
      records: Object.fromEntries(generation.days),
      facts,
      roster,
      range: { days, to: today },
      now,
      marks,
      project,
      head,
      tz: generation.tz,
      note: own.join(" "),
      measureStamp: `${context.rosterKey}:${this.host.statsVersion || 0}:${this.host.epoch || 0}:${api ? 1 : 0}`,
    });
  }

  rounds(generation, marks) {
    const changes = new Map(), known = [...generation.days.keys()].sort()[0];
    for (const record of generation.days.values()) {
      for (const [path, at, round] of record.rounds || []) {
        const place = marks.place(path);
        if (!changes.has(place)) changes.set(place, []);
        changes.get(place).push([at, round]);
      }
    }
    for (const list of changes.values()) list.sort((a, b) => a[0] - b[0]);
    const from = known ? dayStart(known) : Infinity;
    return (path, at) => {
      const list = changes.get(marks.place(path));
      if (!(at >= from) || !list) return 0;
      let round = 1;
      for (const [time, value] of list) { if (time > at) break; round = value; }
      return round;
    };
  }

  ballotsByDecision(api) {
    const byDecision = new Map();
    for (const ballot of safely(() => api.list("ballot") || [], [])) {
      const id = ballot?.values?.decisionId || String(ballot?.id).split("--")[0];
      if (!byDecision.has(id)) byDecision.set(id, []);
      byDecision.get(id).push(ballot);
    }
    return byDecision;
  }

  decisionStates(api, now) {
    const team = safely(() => api.team?.() || null, null), byDecision = this.ballotsByDecision(api), states = new Map();
    return {
      byDecision,
      of(decision) {
        if (!states.has(decision.id)) states.set(decision.id, safely(() => decisionState(decision, byDecision.get(decision.id) || [], { team, now }), undefined));
        return states.get(decision.id);
      },
    };
  }

  facts(api, members, now, roundOf, states) {
    if (typeof api?.list !== "function") throw new Error("Identity's records are unavailable.");
    const list = kind => api.list(kind) || [];
    const comments = list("comment"), decisions = list("decision"), ballots = list("ballot"), tasks = list("task");
    const roots = new Map(comments.map(record => [record.id, record]));
    const topic = id => {
      let path = "";
      try { path = api.comments?.location?.(id)?.path || ""; } catch { path = ""; }
      if (!path) path = roots.get(id)?.values?.anchor?.path || "";
      if (path) {
        const moved = safely(() => api.moves?.resolve?.(path), null);
        if (typeof moved === "string" && moved) path = moved;
      }
      return !path || !(hiddenPath(path) || protectedPath(path) || archivedPath(path, this.host.app) || inStore(path));
    };
    const review = path => safely(() => {
      const page = /\.md$/i.test(path) ? path : `${path}.md`;
      let found = api.reviews?.get?.(page) || null;
      if (!found) {
        const moved = api.moves?.resolve?.(page);
        if (typeof moved === "string" && moved) found = api.reviews?.get?.(moved) || null;
      }
      return found;
    }, null);
    const ended = decision => {
      const state = states?.of(decision);
      return state?.phase === "ended" ? Date.parse(state.deadline || "") || 0 : 0;
    };
    return recordFacts({ comments, decisions, ballots, tasks }, { reviewPath: reviewPagePath, review, roundOf, ended, members, now, topic });
  }

  marks(api) {
    const vault = this.host.app.vault, cache = this.host.app.metadataCache, fronts = new Map(), names = safely(() => rootNames(this.host.app), []);
    const front = path => {
      if (!fronts.has(path)) {
        fronts.set(path, safely(() => {
          let file = vault.getAbstractFileByPath(path);
          if (!file) {
            const moved = api?.moves?.resolve?.(path);
            if (typeof moved === "string" && moved) file = vault.getAbstractFileByPath(moved);
          }
          return file ? cache.getFileCache(file)?.frontmatter || null : null;
        }, null));
      }
      return fronts.get(path);
    };
    const place = path => {
      const found = safely(() => (vault.getAbstractFileByPath(path) ? path : api?.moves?.resolve?.(path) || null), null);
      return spellAs(typeof found === "string" && found ? found : path, names);
    };
    return {
      agentPage: path => agentFolderOf(path) !== null || agentAuthored(front(path)),
      kept: path => Boolean(boardKindOf(path, front(path))),
      place,
    };
  }

  async project(api, marks, now, states, build = "") {
    const list = kind => safely(() => api?.list?.(kind) || [], []);
    const clean = record => record && !record.archived && !record.values?.archived && !Object.keys(record.conflicts || {}).length;
    const tasks = list("task").filter(clean), byStatus = {}, today = dayKey(now);
    for (const task of tasks) {
      const status = typeof task.values?.status === "string" && task.values.status ? task.values.status : "todo";
      byStatus[status] = (byStatus[status] || 0) + 1;
    }
    const done = byStatus.done || 0, canceled = byStatus.canceled || 0;
    const overdue = tasks.filter(task => !["done", "canceled"].includes(task.values?.status) && /^\d{4}-\d\d-\d\d/.test(String(task.values?.due || "")) && String(task.values.due).slice(0, 10) < today).length;
    const waiting = safely(() => (api?.reviews?.list?.() || []).filter(item => item?.state === "pending" || item?.state === "revised").length, 0);
    const open = list("decision").filter(decision => clean(decision) && decision.values?.status === "open" && !reviewPagePath(decision.values)).filter(decision => {
      const state = states?.of(decision);
      return state === undefined ? true : state?.phase === "voting";
    }).length;
    let release = null;
    try {
      for (const record of await this.host.releases()) {
        const at = Date.parse(record.at);
        if (Number.isFinite(at) && (!release || at > release.time)) release = { title: record.title, at: record.at, time: at };
      }
    } catch { release = null; }
    const pages = safely(() => this.host.app.vault.getMarkdownFiles().filter(file => !skipPage(file.path, this.host.app) && !marks.kept(file.path)).length, 0);
    return {
      build,
      pages,
      tasks: { total: tasks.length, open: tasks.length - done - canceled, done, canceled, byStatus, overdue },
      reviews: { waiting },
      decisions: { open },
      release: release ? { title: release.title, at: release.at } : null,
    };
  }
}

module.exports = {
  STATS_RANGES,
  STATS_CHUNK_DAYS,
  STATS_HEATMAP_DAYS,
  STATS_SLICE_MS,
  STATS_PARTIAL_INTERVAL_MS,
  STATS_IDENTITY_WAIT_MS,
  STATS_IDENTITY_MILESTONE,
  STATS_FRONT_MATTER_CACHE_ENTRIES,
  STATS_READ_IDLE_DEADLINE_MS,
  STATS_TIMEOUT_CODE,
  STATS_READ_FAILED_CODE,
  StatsEngine,
};
