"use strict";
const { addDays, dayKey, dayRange, dayStart } = require("../../orbit-core/stats/stats");
const { yieldTurn } = require("../../orbit-collab-core/schedule");
const { digest, hiddenPath, protectedPath, archivedPath } = require("../../orbit-core/collab/markdown");
const { inStore } = require("../../orbit-collab-core/store-layout");
const { agentFolderOf, spellAs, rootNames } = require("../../orbit-collab-core/vault-paths");
const { personColor } = require("../../orbit-core/collab/person-style");
const { reviewPagePath } = require("../../orbit-collab-core/notifications");
const { agentAuthored } = require("../../orbit-core/collab/document-metadata");
const { boardKindOf } = require("../../orbit-core/collab/properties");
const { decisionState } = require("../../orbit-core/collab/decisions-tally");
const { validLogin } = require("../../orbit-core/runtime/login");
const { safely } = require("./common");
const { LOOKBACK_MS, skipPage, skipFile, frontMatterInfo, copiesOf, dayBuilder, recordFacts, mapGet } = require("./stats-records");
const { buildStats } = require("./stats-build");
const { createStatsCache } = require("./stats-cache");
const { STATS_GIT_WINDOW_MARGIN_MS } = require("./stats-index");
const { createStatsLock, abortReason, stoppedError, isPreempted, STATS_STOPPED_CODE } = require("./stats-lock");

const RANGES = Object.freeze([7, 30, 90, 365]), CHUNK_DAYS = 7, HEATMAP_DAYS = 371, SLICE_MS = 20, FM_CACHE_MAX = 10000;
const STATS_PARTIAL_INTERVAL_MS = 250, STATS_IDENTITY_WAIT_MS = 3000, STATS_READ_IDLE_DEADLINE_MS = 60000;
const STATS_TIMEOUT_CODE = "ORBIT_STATS_TIMEOUT", READ_FAILED_CODE = "ORBIT_STATS_READ_FAILED", GIT_DISPOSED = "ORBIT_GIT_DISPOSED";
const IDENTITY_MILESTONE = "identity:journal", IDENTITY_SIGNALS = ["identity:actor", "identity:workspace", "identity:reminders"];
const STARTUP_KEY = Symbol.for("orbit.startup.v1");
const DAYS_NOTE = "Some days could not be read from Git.", FACTS_NOTE = "Comments, decisions and tasks could not be read.";
const PROJECT_NOTE = "Project facts could not be read.", IDENTITY_NOTE = "Comments, decisions and tasks follow once Orbit Identity has started.";
const READ_FAILED = "Statistics could not be read from Git.", IDENTITY_REQUIRED = "Enable Orbit Identity, refresh identity and resolve diagnostics first.";
const NO_REPOSITORY = "Team activity needs a vault that is a Git repository with commits.";
const PUBLIC_MESSAGES = new Set([
  READ_FAILED, IDENTITY_REQUIRED, NO_REPOSITORY,
  "Orbit Notify is unloading.", "Git activity needs a desktop vault folder.", "days must be 7, 30, 90 or 365.",
]);

const errName = e => e?.name || "Error";
const resolveMove = (api, p) => { const m = safely(() => api?.moves?.resolve?.(p), null); return typeof m === "string" && m ? m : ""; };
const chunksOf = days => days.reduce((out, d) => {
  const last = out.at(-1);
  if (last && last.length < CHUNK_DAYS && addDays(last.at(-1), -1) === d) last.push(d); else out.push([d]);
  return out;
}, []);
const rosterSig = members => digest(JSON.stringify(
  (members || []).filter(m => validLogin(m?.id)).map(m => [
    m.id, typeof m.label === "string" ? m.label : "", m.agent === true,
    Array.isArray(m.aliases) ? m.aliases : [], typeof m.alias === "string" ? m.alias : "",
  ]).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)),
));
function raceAbort(promise, signal) {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(abortReason(signal));
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(abortReason(signal));
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(v => { signal.removeEventListener?.("abort", onAbort); resolve(v); }, e => { signal.removeEventListener?.("abort", onAbort); reject(e); });
  });
}

class StatsEngine {
  constructor(host, { now = () => Date.now(), setTimer = (cb, ms) => setTimeout(cb, ms), clearTimer = h => clearTimeout(h), yieldTo = yieldTurn, scheduler = null, fs, paths } = {}) {
    Object.assign(this, {
      host, now, setTimer, clearTimer, yieldTo, schedulerOverride: scheduler,
      lock: createStatsLock(), runs: new Map(), backfills: new Map(), memo: new Map(), frontMatters: new Map(), waits: new Set(), disposed: false,
      counters: { computes: 0, builds: 0, partials: 0, chunks: 0, memoHits: 0 },
    });
    this.cache = createStatsCache({
      app: host.app, gitReader: () => this.host.gitReader(), logger: host.logger,
      now, setTimer, clearTimer, ...(fs ? { fs } : {}), ...(paths ? { paths } : {}),
    });
  }
  warn(event, data) { this.host.logger?.warn?.(event, data); }
  load({ days = 30, refresh = false, onProgress, signal } = {}) {
    if (!RANGES.includes(days)) return Promise.reject(new Error("days must be 7, 30, 90 or 365."));
    if (this.disposed) return Promise.reject(stoppedError());
    const key = `${days}:${refresh === true ? 1 : 0}`;
    return this.join(this.runFor(this.runs, key, (s, r) => this.compute({ days, refresh: refresh === true, signal: s, report: r })), { onProgress, signal });
  }
  backfill({ onProgress, signal } = {}) {
    if (this.disposed) return Promise.reject(stoppedError());
    return this.join(this.runFor(this.backfills, "backfill", (s, r) => this.fill({ signal: s, report: r })), { onProgress, signal });
  }
  runFor(map, key, work) {
    let run = map.get(key);
    if (run && !run.settled && !run.controller.signal.aborted) return run;
    run = { callers: new Set(), controller: new AbortController(), settled: false, map, key, deadline: null };
    map.set(key, run);
    this.armDeadline(run);
    Promise.resolve().then(() => work(run.controller.signal, ev => { this.armDeadline(run); this.report(run, ev); }))
      .then(value => this.finish(run, { value }), error => this.finish(run, { error }));
    return run;
  }
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const w of [...this.waits]) w();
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
  armDeadline(run) {
    if (run.deadline !== null) this.clearTimer(run.deadline);
    run.deadline = null;
    if (run.settled || this.disposed) return;
    run.deadline = this.setTimer(() => {
      run.deadline = null;
      if (run.settled || run.controller.signal.aborted) return;
      const err = Object.assign(new Error(READ_FAILED), { code: STATS_TIMEOUT_CODE });
      this.warn("notify.stats-timeout", { run: String(run.key) });
      run.controller.abort(err);
      this.finish(run, { error: err });
    }, STATS_READ_IDLE_DEADLINE_MS);
  }
  join(run, { onProgress, signal } = {}) {
    if (signal?.aborted) return Promise.reject(abortReason(signal));
    return new Promise((resolve, reject) => {
      const caller = { onProgress: typeof onProgress === "function" ? onProgress : null, resolve, reject, detach: () => {} };
      run.callers.add(caller);
      if (typeof signal?.addEventListener === "function") {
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
    for (const c of [...run.callers]) if (c.onProgress) { try { c.onProgress(event); } catch (e) { this.warn("notify.stats-progress", { error: errName(e) }); } }
  }
  finish(run, outcome) {
    if (run.settled) return;
    run.settled = true;
    if (run.deadline !== null) { this.clearTimer(run.deadline); run.deadline = null; }
    if (run.map?.get(run.key) === run) run.map.delete(run.key);
    for (const c of [...run.callers]) { c.detach(); if (Object.hasOwn(outcome, "error")) c.reject(outcome.error); else c.resolve(outcome.value); }
    run.callers.clear();
  }
  stopped(signal) { return this.disposed || !this.host.active || Boolean(signal?.aborted); }
  stopError(err, signal) {
    return signal?.aborted ? abortReason(signal) : (this.disposed || !this.host.active) ? stoppedError() : (err?.name === "AbortError" || err?.code === STATS_STOPPED_CODE) ? err : null;
  }
  publicError(err, signal) {
    return this.stopError(err, signal) || (err instanceof Error && PUBLIC_MESSAGES.has(err.message) ? err : Object.assign(new Error(READ_FAILED), { code: READ_FAILED_CODE, cause: err }));
  }
  checkAborted(signal) { if (this.stopped(signal)) throw this.stopError(null, signal) || stoppedError(); }
  scheduler() { return this.schedulerOverride || safely(() => this.host.app?.[STARTUP_KEY] || null, null); }
  identityState(api, { waited = false } = {}) {
    if (!api) return "absent";
    const s = this.scheduler();
    if (safely(() => s?.reached?.(IDENTITY_MILESTONE) === true, false)) return "ready";
    if (!IDENTITY_SIGNALS.some(n => safely(() => s?.reached?.(n) === true, false)) && safely(() => api.getActor?.() || "", "")) return "ready";
    return waited ? "starting" : "waiting";
  }
  waitForIdentity(signal) {
    const s = this.scheduler();
    return new Promise(resolve => {
      let done = false, timer = null;
      const end = () => { if (done) return; done = true; if (timer !== null) this.clearTimer(timer); signal?.removeEventListener?.("abort", end); this.waits.delete(end); resolve(); };
      this.waits.add(end);
      timer = this.setTimer(end, STATS_IDENTITY_WAIT_MS);
      signal?.addEventListener?.("abort", end, { once: true });
      Promise.resolve(safely(() => s?.when?.(IDENTITY_MILESTONE, { waitMs: STATS_IDENTITY_WAIT_MS }), null)).then(end, end);
    });
  }
  async ready({ signal, report, waitForIdentity = true } = {}) {
    this.checkAborted(signal);
    let api = safely(() => this.host.provider?.() || null, null), identity = this.identityState(api);
    if (identity === "waiting") {
      if (waitForIdentity) { report?.({ phase: "identity" }); await this.waitForIdentity(signal); this.checkAborted(signal); api = safely(() => this.host.provider?.() || null, null); }
      identity = this.identityState(api, { waited: true });
    }
    const actor = safely(() => api?.getActor?.() || "", "");
    if (api && actor && typeof this.host.sameIdentity === "function" && !this.host.sameIdentity(actor, api)) throw new Error(IDENTITY_REQUIRED);
    const git = await raceAbort(Promise.resolve(this.host.gitReader()), signal), head = await raceAbort(git.head(), signal);
    if (!head) throw new Error(NO_REPOSITORY);
    this.checkAborted(signal);
    return { api, actor, identity, git, head };
  }
  members(api) { const m = safely(() => api?.getMembers?.(), null); return Array.isArray(m) ? m : []; }
  roster(api, members) {
    const joinedAt = new Map();
    for (const i of safely(() => api?.list?.("member") || [], [])) if (validLogin(i?.id) && i.history?.[0]?.at) joinedAt.set(i.id, i.history[0].at);
    return members.filter(m => validLogin(m?.id)).map(m => {
      const aliases = [...(Array.isArray(m.aliases) ? m.aliases : []), ...(typeof m.alias === "string" ? [m.alias] : [])].filter(a => typeof a === "string" && a);
      return {
        id: m.id, label: typeof m.label === "string" && m.label.trim() ? m.label.trim() : m.id, hue: personColor(m.id, members),
        ...(m.agent === true ? { agent: true } : {}), ...(joinedAt.has(m.id) ? { joinedAt: joinedAt.get(m.id) } : {}), ...(aliases.length ? { aliases } : {}),
      };
    });
  }
  fresh(gen, day) { const e = gen.index.entry(day), r = gen.days.get(day); return Boolean(e && r && r.key === e.key); }
  context(ready, days, today) {
    const { api, identity } = ready, members = this.members(api), rosterKey = rosterSig(members);
    const factsKey = JSON.stringify([
      identity, this.host.epoch || 0, this.host.statsVersion || 0,
      safely(() => String(api?.journalRevision?.() ?? ""), ""), safely(() => String(api?.workspace?.recordsRevision ?? ""), ""),
      rosterKey, Boolean(api), String(api?.build || ""),
    ]);
    return { days, today, members, factsKey, rosterKey };
  }
  memoKey(ctx, gen) { return JSON.stringify([ctx.days, ctx.today, gen.serial, gen.rules, gen.revision, ctx.factsKey]); }
  async compute(opts) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try { return await this.computeOnce(opts); }
      catch (err) {
        if (attempt === 0 && err?.code === GIT_DISPOSED && !this.stopped(opts.signal)) continue;
        if (err?.code === GIT_DISPOSED && !this.stopped(opts.signal)) this.warn("notify.stats-failed", { phase: "git", error: errName(err), code: err.code });
        throw this.publicError(err, opts.signal);
      }
    }
  }
  async traced(spanName, spanArgs, outcome, signal, fn, { phasePrefix = "", swallowDisposed = false, wrapError = false, extraEnd } = {}) {
    const startedAt = this.now(), span = this.host.logger?.span?.(spanName, spanArgs);
    let stop = null;
    try { return await fn(startedAt); }
    catch (err) {
      stop = this.stopError(err, signal);
      outcome.error = err?.code || errName(err);
      if (!stop && (!swallowDisposed || err?.code !== GIT_DISPOSED)) this.warn("notify.stats-failed", { phase: `${phasePrefix}${outcome.phase}`, error: errName(err), code: err?.code ?? null });
      throw wrapError ? this.publicError(err, signal) : (stop || err);
    } finally { span?.end?.({ ...outcome, stopped: Boolean(stop), ms: this.now() - startedAt, ...extraEnd?.() }); }
  }
  async computeOnce({ days, refresh, signal, report }) {
    this.counters.computes++;
    const outcome = { days, refresh, ok: false, phase: "identity", computed: 0, stale: 0, identity: "" };
    return this.traced("notify.stats", { days, refresh }, outcome, signal, async startedAt => {
      const ready = await this.ready({ signal, report });
      outcome.identity = ready.identity;
      outcome.phase = "cache";
      const gen = await this.cache.open({ identity: ready.identity, members: () => this.members(ready.api) });
      this.checkAborted(signal);
      const today = dayKey(this.now()), from = addDays(today, -(days - 1));
      const first = days >= 365 ? addDays(today, -(HEATMAP_DAYS - 1)) : addDays(from, -days);
      const range = dayRange(from, today).reverse(), baseline = dayRange(first, addDays(from, -1)).reverse(), notes = [];
      outcome.phase = "index";
      report({ phase: "index" });
      let indexed = true;
      try { await raceAbort(gen.index.cover(ready.git, ready.head, first, { signal }), signal); }
      catch (err) {
        if (this.stopError(err, signal) || err?.code === GIT_DISPOSED) throw err;
        indexed = false;
        notes.push(DAYS_NOTE);
        this.warn("notify.stats-index", { error: errName(err) });
      }
      const stale = indexed ? [...range, ...baseline].filter(d => refresh || !this.fresh(gen, d)) : [], context = this.context(ready, days, today);
      outcome.stale = stale.length;
      if (!refresh && indexed && !stale.length) {
        const hit = this.memo.get(days);
        if (hit && hit.key === this.memoKey(context, gen)) { this.counters.memoHits++; outcome.ok = true; outcome.phase = "memo"; return hit.result; }
      }
      outcome.phase = "days";
      const shared = { ready, generation: gen, context, days, today, notes: [...notes], signal };
      let lastPartialAt = startedAt, lastBuildMs = 0;
      const emitPartial = async (done, total) => {
        const builtAt = this.now(), partial = await this.assemble({ ...shared, partial: true });
        lastBuildMs = this.now() - builtAt;
        lastPartialAt = this.now();
        this.counters.partials++;
        report({ phase: "days", done, total, partial });
      };
      if (stale.length && !this.memo.has(days) && range.some(d => gen.days.has(d))) await emitPartial(0, stale.length);
      try {
        outcome.computed = await this.days(stale, {
          ready, generation: gen, priority: "foreground", force: refresh, signal,
          onChunk: async (done, total, chunk, rem) => {
            report({ phase: "days", done, total, day: chunk.at(-1) });
            if (rem > 0 && this.now() - lastPartialAt >= Math.max(STATS_PARTIAL_INTERVAL_MS, lastBuildMs * 4)) await emitPartial(done, total);
          },
        });
      } catch (err) {
        if (this.stopError(err, signal) || err?.code === GIT_DISPOSED) throw err;
        notes.push(DAYS_NOTE);
        this.warn("notify.stats-days", { error: errName(err) });
      }
      this.checkAborted(signal);
      outcome.phase = "facts";
      report({ phase: "facts" });
      const result = await this.assemble({ ...shared, notes, partial: false, report });
      this.checkAborted(signal);
      if (!result.coverage?.note) this.memo.set(days, { key: this.memoKey(context, gen), result });
      outcome.ok = true;
      outcome.phase = "done";
      return result;
    }, { swallowDisposed: true, extraEnd: () => ({ cached: this.cache.current?.days.size || 0 }) });
  }
  async fill({ signal, report }) {
    const outcome = { ok: false, phase: "identity", computed: 0, stale: 0 };
    return this.traced("notify.stats-backfill", {}, outcome, signal, async () => {
      const ready = await this.ready({ signal, report, waitForIdentity: false });
      outcome.phase = "cache";
      const gen = await this.cache.open({ identity: ready.identity, members: () => this.members(ready.api) });
      const today = dayKey(this.now()), first = addDays(today, -(HEATMAP_DAYS - 1));
      outcome.phase = "index";
      await raceAbort(gen.index.cover(ready.git, ready.head, first, { signal }), signal);
      const wanted = dayRange(first, today).reverse(), stale = wanted.filter(d => !this.fresh(gen, d));
      outcome.stale = stale.length;
      outcome.phase = "days";
      outcome.computed = await this.days(stale, {
        ready, generation: gen, priority: "background", signal,
        onChunk: (done, total, chunk) => report({ phase: "backfill", done, total, day: chunk.at(-1) }),
      });
      if (outcome.computed) await this.cache.save();
      if (this.cache.current !== gen || wanted.some(day => !this.fresh(gen, day))) throw new Error(READ_FAILED);
      outcome.ok = true;
      return { days: wanted.length, computed: outcome.computed };
    }, { phasePrefix: "backfill-", wrapError: true });
  }
  async days(list, { ready, generation: gen, priority = "foreground", force = false, signal = null, onChunk = null }) {
    if (!list.length) return 0;
    const { git } = ready;
    const batch = await raceAbort(gen.index.shasFor(git, ready.head, list, { signal }), signal);
    if (!batch) throw new Error(READ_FAILED);
    const { head, history } = batch;
    const real = list.filter(d => d >= (history || "")).sort(), addedByDay = new Map();
    let moved = null;
    if (real.length) {
      const oldest = dayStart(real[0]), newestEnd = dayStart(addDays(real.at(-1), 1));
      const [events, files] = await raceAbort(Promise.all([
        git.fileEvents({ since: oldest - LOOKBACK_MS - STATS_GIT_WINDOW_MARGIN_MS, until: newestEnd + STATS_GIT_WINDOW_MARGIN_MS, head, signal }),
        git.addedFiles({ since: oldest - STATS_GIT_WINDOW_MARGIN_MS, until: newestEnd + STATS_GIT_WINDOW_MARGIN_MS, head }),
      ]), signal);
      moved = copiesOf(events);
      for (const c of files || []) if (c?.at > 0) mapGet(addedByDay, dayKey(c.at), () => []).push(c);
    }
    const chunks = chunksOf(list), release = priority === "foreground" ? this.lock.reserve() : () => {};
    let done = 0, computed = 0;
    try {
      for (let at = 0; at < chunks.length; at++) {
        for (;;) {
          try { computed += await this.lock.run(s => this.chunk(chunks[at], { git, batch, generation: gen, force, moved, addedByDay, ends: this.frontMatters, signal: s }), { priority, signal }); break; }
          catch (err) { if (isPreempted(err) && !this.stopped(signal)) continue; throw err; }
        }
        done += chunks[at].length;
        if (onChunk) await onChunk(done, list.length, chunks[at], chunks.length - at - 1);
      }
    } finally { release(); }
    return computed;
  }
  async chunk(days, { git, batch, generation: gen, force = false, moved = null, addedByDay = new Map(), ends = new Map(), signal = null }) {
    const { head, entries, history } = batch, wanted = days.filter(day => force || !this.fresh(gen, day));
    if (!wanted.length) return 0;
    const inHistory = wanted.filter(d => d >= (history || ""));
    let slice = this.now();
    const pace = async () => { this.checkAborted(signal); if (this.now() - slice >= SLICE_MS) { await this.yieldTo(); slice = this.now(); this.checkAborted(signal); } };
    const frontMatter = async blobs => {
      const missing = blobs.filter(b => !ends.has(b)), out = new Map();
      if (missing.length) {
        const read = await raceAbort(git.blobs(missing, { signal }), signal);
        for (const b of missing) { const f = read.get(b), info = typeof f?.text === "string" ? frontMatterInfo(f.text) : null; out.set(b, info); if (f && !f.missing) ends.set(b, info); }
        while (ends.size > FM_CACHE_MAX) ends.delete(ends.keys().next().value);
      }
      for (const b of blobs) if (!out.has(b) && ends.has(b)) { const info = ends.get(b); ends.delete(b); ends.set(b, info); out.set(b, info); }
      return out;
    };
    const builder = dayBuilder({
      skip: p => skipPage(p, this.host.app), skipFile: p => skipFile(p, this.host.app),
      moved, locale: "zh", days: new Set(inHistory), pace, frontMatter, subject: p => agentFolderOf(p) === null,
    });
    const shas = wanted.flatMap(d => entries.get(d).shas);
    if (shas.length) await raceAbort(git.patchLog({ commits: shas, head, signal }, c => builder.add(c)), signal);
    await builder.settle();
    builder.addFiles(inHistory.flatMap(d => addedByDay.get(d) || []));
    this.checkAborted(signal);
    let computed = 0;
    for (const day of wanted) {
      const e = entries.get(day);
      if (gen.index.entry(day)?.key !== e.key) continue;
      gen.days.set(day, { ...builder.record(day), key: e.key, commits: e.commits });
      computed++;
    }
    this.counters.chunks++;
    this.cache.changed(gen);
    return computed;
  }
  async assemble({ ready, generation: gen, context, days, today, notes, signal, partial = false, report = null }) {
    const { api, identity, head } = ready, now = this.now(), marks = this.marks(api), own = [...notes];
    const readyApi = api && identity === "ready" ? api : null, states = readyApi ? this.decisionStates(readyApi, now) : null;
    let facts = [], project = null;
    if (readyApi) { try { facts = this.facts(readyApi, context.members, now, this.rounds(gen, marks), states); } catch (e) { own.push(FACTS_NOTE); if (!partial) this.warn("notify.stats-facts", { error: errName(e) }); } }
    else if (api) own.push(IDENTITY_NOTE);
    try { project = await this.project(readyApi, marks, now, states, String(api?.build || "")); } catch (e) { own.push(PROJECT_NOTE); if (!partial) this.warn("notify.stats-project", { error: errName(e) }); }
    this.checkAborted(signal);
    if (!partial) report?.({ phase: "build" });
    this.counters.builds++;
    return buildStats({
      records: gen.days, facts, roster: this.roster(api, context.members), range: { days, to: today },
      now, marks, project, head, tz: gen.tz, note: own.join(" "),
      measureStamp: `${context.rosterKey}:${this.host.statsVersion || 0}:${this.host.epoch || 0}:${api ? 1 : 0}`,
    });
  }
  rounds(gen, marks) {
    const changes = new Map(), known = [...gen.days.keys()].sort()[0];
    for (const rec of gen.days.values()) for (const [p, at, r] of rec.rounds || []) mapGet(changes, marks.place(p), () => []).push([at, r]);
    if (!changes.size) return () => 0;
    for (const list of changes.values()) list.sort((a, b) => a[0] - b[0]);
    const from = known ? dayStart(known) : Infinity;
    return (p, at) => { const list = changes.get(marks.place(p)); if (!(at >= from) || !list) return 0; let r = 1; for (const [t, v] of list) { if (t > at) break; r = v; } return r; };
  }
  decisionStates(api, now) {
    const team = safely(() => api.team?.() || null, null), byDecision = new Map(), states = new Map();
    for (const b of safely(() => api.list("ballot") || [], [])) mapGet(byDecision, b?.values?.decisionId || String(b?.id).split("--")[0], () => []).push(b);
    return { byDecision, of: d => mapGet(states, d.id, () => safely(() => decisionState(d, byDecision.get(d.id) || [], { team, now }), undefined)) };
  }
  facts(api, members, now, roundOf, states) {
    if (typeof api?.list !== "function") throw new Error("Identity's records are unavailable.");
    const list = k => api.list(k) || [], comments = list("comment"), decisions = list("decision"), ballots = list("ballot"), tasks = list("task");
    const roots = new Map(comments.map(r => [r.id, r]));
    const topic = id => {
      let p = safely(() => api.comments?.location?.(id)?.path || "", "") || roots.get(id)?.values?.anchor?.path || "";
      if (p) p = resolveMove(api, p) || p;
      return !p || !(hiddenPath(p) || protectedPath(p) || archivedPath(p, this.host.app) || inStore(p));
    };
    const review = p => safely(() => { const page = /\.md$/i.test(p) ? p : `${p}.md`; return api.reviews?.get?.(page) || api.reviews?.get?.(resolveMove(api, page) || page) || null; }, null);
    const ended = d => { const st = states?.of(d); return st?.phase === "ended" ? Date.parse(st.deadline || "") || 0 : 0; };
    return recordFacts({ comments, decisions, ballots, tasks }, { reviewPath: reviewPagePath, review, roundOf, ended, members, now, topic });
  }
  marks(api) {
    const vault = this.host.app.vault, cache = this.host.app.metadataCache, fronts = new Map(), names = safely(() => rootNames(this.host.app), []);
    const front = p => mapGet(fronts, p, () => safely(() => {
      const moved = resolveMove(api, p), file = vault.getAbstractFileByPath(p) || (moved ? vault.getAbstractFileByPath(moved) : null);
      return file ? cache.getFileCache(file)?.frontmatter || null : null;
    }, null));
    return {
      agentPage: p => agentFolderOf(p) !== null || agentAuthored(front(p)),
      kept: p => Boolean(boardKindOf(p, front(p))),
      place: p => spellAs(safely(() => (vault.getAbstractFileByPath(p) ? p : resolveMove(api, p) || null), null) || p, names),
    };
  }
  async project(api, marks, now, states, build = "") {
    const list = k => safely(() => api?.list?.(k) || [], []), clean = r => r && !r.archived && !r.values?.archived && !Object.keys(r.conflicts || {}).length;
    const tasks = list("task").filter(clean), byStatus = {}, today = dayKey(now);
    for (const task of tasks) { const s = typeof task.values?.status === "string" && task.values.status ? task.values.status : "todo"; byStatus[s] = (byStatus[s] || 0) + 1; }
    const done = byStatus.done || 0, canceled = byStatus.canceled || 0;
    const overdue = tasks.filter(tk => tk.values?.status !== "done" && tk.values?.status !== "canceled" && /^\d{4}-\d\d-\d\d/.test(String(tk.values?.due || "")) && String(tk.values.due).slice(0, 10) < today).length;
    const waiting = safely(() => (api?.reviews?.list?.() || []).filter(i => i?.state === "pending" || i?.state === "revised").length, 0);
    const open = list("decision").filter(d => clean(d) && d.values?.status === "open" && !reviewPagePath(d.values) && (states?.of(d) === undefined || states.of(d)?.phase === "voting")).length;
    let release = null;
    try {
      for (const r of await this.host.releases()) {
        const at = Date.parse(r.at);
        if (Number.isFinite(at) && (!release || at > release.time)) release = { title: r.title, at: r.at, time: at };
      }
    } catch { release = null; }
    const pages = safely(() => this.host.app.vault.getMarkdownFiles().filter(f => !skipPage(f.path, this.host.app) && !marks.kept(f.path)).length, 0);
    return {
      build, pages, tasks: { total: tasks.length, open: tasks.length - done - canceled, done, canceled, byStatus, overdue },
      reviews: { waiting }, decisions: { open }, release: release ? { title: release.title, at: release.at } : null,
    };
  }
}
module.exports = { STATS_PARTIAL_INTERVAL_MS, STATS_IDENTITY_WAIT_MS, STATS_READ_IDLE_DEADLINE_MS, STATS_TIMEOUT_CODE, StatsEngine };
