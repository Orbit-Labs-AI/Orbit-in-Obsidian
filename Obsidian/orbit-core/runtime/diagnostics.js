"use strict";

const SINK_VERSION = 2;
const LEVELS = Object.freeze(["error", "warn", "perf", "info"]);
const DEFAULTS = Object.freeze({ slowMs: 250, ringSize: 500, flushMs: 1800000, urgentMs: 60000, maxPerFlush: 200, maxPending: 1000, writeDeadlineMs: 30000 });
const MAX_STRING = 300, MAX_DEPTH = 3, MAX_ITEMS = 20, MAX_KEYS = 30, SLOWEST = 3;
const FILE_BYTES = 4 * 1048576, PERF_BYTES = 3 * 1048576, FILE_URGENT_RESERVE_BYTES = 1048576, KEEP_MONTHS = 3;
const SLEEP_MS = 60000, HEARTBEAT_MS = 15000, MISSING_FILE = -1;
const MONTH = /^\d{4}-(?:0[1-9]|1[0-2])$/;
const DIAG_STATE = Symbol.for("orbit.diagnostics.state.v2");
const CONTENT_KEY = /^(?:text|content|body|markdown|excerpt|note)$/i;
const LOCAL_TIER = "local";
const URGENT_LEVELS = Object.freeze(["error", "warn"]);
const DIAGNOSTICS_FULL_CODE = "ORBIT_DIAGNOSTICS_FULL";
const DIAGNOSTICS_WRITE_TIMEOUT_CODE = "ORBIT_DIAGNOSTICS_WRITE_TIMEOUT";

const now = () => Date.now();
const defaultMonoTicks = () => (typeof performance !== "undefined" && typeof performance.now === "function" ? performance.now() : NaN);
const defaultSuiteBuild = () => (typeof __ORBIT_SUITE_BUILD__ === "string" && __ORBIT_SUITE_BUILD__ ? __ORBIT_SUITE_BUILD__ : undefined);
const iso = time => new Date(time).toISOString();
const monthOf = time => iso(time).slice(0, 7);
const cut = (v, limit) => (v.length > limit ? `${v.slice(0, limit - 1)}…` : v);
const errorFields = error => require("./error-fields").errorFields(error);

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
const URL_USER = /\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@?#]+@/gi;
const TOKEN = /\b(?:gh[pousr]_[A-Za-z0-9]{4,}|github_pat_[A-Za-z0-9_]{4,})/g;

function homeDirectory() {
  try { const h = require("os").homedir(); if (typeof h === "string" && h.length > 1) return h; } catch {}
  try { const h = typeof process !== "undefined" ? process.env?.HOME || process.env?.USERPROFILE : ""; if (typeof h === "string" && h.length > 1) return h; } catch {}
  return "";
}

function tryPowerMonitor() {
  try {
    const e = require("electron"), pm = e?.powerMonitor || e?.remote?.powerMonitor;
    return pm && typeof pm.on === "function" ? pm : null;
  } catch { return null; }
}

function pathForms(value) {
  if (typeof value !== "string" || value.length < 2) return [];
  const trimmed = value.replace(/[\\/]+$/, "");
  return [...new Set([trimmed, trimmed.replace(/\\/g, "/")])].filter(f => f.length > 1);
}

function redactor(base, home) {
  const pairs = [];
  const baseForms = pathForms(base), homeForms = pathForms(home);
  for (const f of baseForms) pairs.push([f, "<vault>"]);
  const homeRel = new Set();
  for (const b of baseForms) for (const h of homeForms) {
    const sep = b[h.length];
    if (b.startsWith(h) && (sep === "/" || sep === "\\")) homeRel.add(`~${b.slice(h.length)}`);
  }
  for (const f of homeRel) pairs.push([f, "<vault>"]);
  for (const f of homeForms) pairs.push([f, "~"]);
  pairs.sort((a, b) => b[0].length - a[0].length);
  return text => {
    let out = text;
    for (const [p, mark] of pairs) if (out.includes(p)) out = out.split(p).join(mark);
    if (out.includes("@")) out = out.replace(URL_USER, "$1<credentials>@");
    if (out.includes("_")) out = out.replace(TOKEN, "<token>");
    return out.includes("@") ? out.replace(EMAIL, "<email>") : out;
  };
}

function scrubDeep(value, scrub) {
  if (typeof value === "string") return scrub(value);
  if (Array.isArray(value)) return value.map(item => scrubDeep(item, scrub));
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = scrubDeep(v, scrub);
    return out;
  }
  return value;
}

function clean(value, depth = 0) {
  if (value === null || value === undefined) return value === null ? null : undefined;
  if (typeof value === "string") return cut(value, MAX_STRING);
  if (typeof value === "number") return Number.isFinite(value) ? value : String(value);
  if (typeof value === "boolean") return value;
  if (value instanceof Error) return errorFields(value);
  if (depth >= MAX_DEPTH) return Array.isArray(value) ? `[${value.length} items]` : "{…}";
  if (Array.isArray(value)) {
    const items = value.slice(0, MAX_ITEMS).map(item => clean(item, depth + 1));
    if (value.length > MAX_ITEMS) items.push(`… ${value.length - MAX_ITEMS} more`);
    return items;
  }
  if (typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value).slice(0, MAX_KEYS)) {
      if (v !== undefined) out[cut(k, 60)] = CONTENT_KEY.test(k) ? "<redacted>" : clean(v, depth + 1);
    }
    return out;
  }
  return cut(String(value), MAX_STRING);
}

function thin(records) {
  const byEvent = new Map(), kept = new Set(), summaries = [];
  for (const r of records) {
    if (r?.level !== "perf") continue;
    if (r.event === "perf.summary") { summaries.push(r); continue; }
    let list = byEvent.get(r.event);
    if (!list) byEvent.set(r.event, (list = []));
    list.push(r);
  }
  let data = null;
  const count = (event, entry) => {
    data ||= {};
    const sum = data[event] || (data[event] = { n: 0, total: 0, max: 0 });
    sum.n += Number(entry.n) || 0;
    sum.total += Number(entry.total) || 0;
    sum.max = Math.max(sum.max, Number(entry.max) || 0);
    if (entry.slow || sum.slow) sum.slow = (sum.slow || 0) + (Number(entry.slow) || 0);
  };
  for (const s of summaries) for (const [ev, entry] of Object.entries(s.data || {})) count(ev, entry || {});
  for (const [ev, list] of byEvent) {
    for (const r of [...list].sort((a, b) => (b.ms || 0) - (a.ms || 0)).slice(0, SLOWEST)) kept.add(r);
    for (const r of list) if (!kept.has(r)) count(ev, { n: 1, total: r.ms || 0, max: r.ms || 0, slow: 1 });
  }
  const out = records.filter(r => r?.level !== "perf" || kept.has(r));
  const from = summaries.at(-1) || records.at(-1);
  if (data) {
    const summaryEntry = { v: 1, ts: from.ts, device: from.device, plugin: "orbit", level: "perf", event: "perf.summary", data };
    const summaryBuild = from?.build || records.find(r => r?.build)?.build || defaultSuiteBuild();
    if (summaryBuild) summaryEntry.build = summaryBuild;
    if (from.login) summaryEntry.login = from.login;
    out.push(summaryEntry);
  }
  return out;
}

function capWithSummary(records, limit) {
  if (records.length <= limit) return { batch: records, droppedCount: 0 };
  let lastSummary = null;
  const regular = [];
  for (const r of records) {
    if (r?.level === "perf" && r?.event === "perf.summary") lastSummary = r;
    else regular.push(r);
  }
  const batch = regular.slice(0, Math.max(0, limit - (lastSummary ? 1 : 0)));
  if (lastSummary) batch.push(lastSummary);
  return { batch, droppedCount: Math.max(0, records.length - batch.length) };
}

function sleepGuard(wallClock = now, ticks = defaultMonoTicks, options = {}) {
  const sleepMs = Number.isFinite(options?.sleepMs) && options.sleepMs > 0 ? options.sleepMs : SLEEP_MS;
  const isCustom = wallClock !== now || ticks !== defaultMonoTicks;
  const pm = options?.powerMonitor !== undefined ? options.powerMonitor : (!isCustom ? tryPowerMonitor() : null);
  let wall = wallClock(), mono = ticks(), lastBeat = wall, sleep = null, suspendAt = NaN, intervalId = null;

  const mark = (until, gap) => {
    const eff = Math.max(sleepMs, Number(gap) || 0);
    if (!sleep || until >= sleep.until) sleep = { until, ms: eff };
  };
  const onSuspend = () => { suspendAt = wallClock(); };
  const onResume = () => { const r = wallClock(); mark(r, Number.isFinite(suspendAt) ? r - suspendAt : sleepMs); suspendAt = NaN; };
  if (pm?.on) { try { pm.on("suspend", onSuspend); pm.on("resume", onResume); } catch {} }
  if ((options?.heartbeat ?? !isCustom) && typeof setInterval === "function") {
    const beatMs = Number.isFinite(options?.heartbeatMs) && options.heartbeatMs > 0 ? options.heartbeatMs : HEARTBEAT_MS;
    intervalId = setInterval(() => {
      const cur = wallClock(), jumped = cur - lastBeat;
      if (jumped >= beatMs + sleepMs) mark(cur, jumped - beatMs);
      lastBeat = cur;
    }, beatMs);
    intervalId?.unref?.();
  }
  const guard = ms => {
    const nextWall = wallClock(), nextMono = ticks(), gap = (nextWall - wall) - (nextMono - mono);
    if (gap >= sleepMs) mark(nextWall, gap);
    if (!intervalId && !isCustom && nextWall - lastBeat >= HEARTBEAT_MS + sleepMs) mark(nextWall, nextWall - lastBeat - HEARTBEAT_MS);
    wall = nextWall; mono = nextMono; lastBeat = nextWall;
    return Boolean(sleep) && ms >= sleep.ms && nextWall - ms <= sleep.until - sleep.ms;
  };
  guard.stop = () => {
    if (intervalId !== null) { clearInterval(intervalId); intervalId = null; }
    const off = pm?.removeListener || pm?.off;
    if (off) { try { off.call(pm, "suspend", onSuspend); off.call(pm, "resume", onResume); } catch {} }
  };
  return guard;
}

function withinDeadline(work, deadlineMs) {
  const limitMs = Number.isFinite(deadlineMs) && deadlineMs > 0 ? deadlineMs : DEFAULTS.writeDeadlineMs;
  let timer = null;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error("A diagnostics write did not finish in time."), { code: DIAGNOSTICS_WRITE_TIMEOUT_CODE })), limitMs);
    timer?.unref?.();
  });
  return Promise.race([Promise.resolve().then(work), deadline]).finally(() => clearTimeout(timer));
}

function createSink({ app, ...options } = {}) {
  const settings = { ...DEFAULTS, ...options };
  const capacity = Math.max(1, Math.trunc(Number(settings.ringSize)) || DEFAULTS.ringSize);
  const ringSlots = new Array(capacity), pending = [], summary = new Map(), attachments = new Map(), localTierRecords = new WeakSet();
  const createSleepGuard = typeof options.createSleepGuard === "function" ? options.createSleepGuard : () => sleepGuard();
  const home = homeDirectory();
  let ringStart = 0, ringLength = 0, sleepDetector = null, writer = null, perfWriter = null, sharedMode = false;
  let device = "", login = "", timer = null, timerAt = 0, flushing = null, dropped = 0, fullMonth = "";
  let latestBuild = defaultSuiteBuild(), scrub = redactor("", home), binding = 0, offQuit = null;
  const retried = new WeakSet();
  const counts = { error: 0, warn: 0, perf: 0, info: 0, written: 0, writtenLocal: 0, dropped: 0 };

  const writable = () => Boolean(writer || perfWriter);
  const clearTimer = () => { if (timer) clearTimeout(timer); timer = null; timerAt = 0; };
  const ringRecords = () => Array.from({ length: ringLength }, (_, i) => ringSlots[(ringStart + i) % capacity]);

  function schedule(delay) {
    if (!writable() || (!pending.length && !summary.size)) return;
    const at = now() + delay;
    if (timer && timerAt <= at) return;
    clearTimer();
    timerAt = at;
    timer = setTimeout(() => { timer = null; timerAt = 0; void sink.flush(); }, delay);
    timer?.unref?.();
  }

  function remember(record) {
    if (ringLength < capacity) { ringSlots[(ringStart + ringLength++) % capacity] = record; return; }
    ringSlots[ringStart] = record;
    ringStart = (ringStart + 1) % capacity;
  }

  function keep(record) {
    pending.push(record);
    if (pending.length > settings.maxPending) {
      dropped += pending.length - settings.maxPending;
      pending.splice(0, pending.length - settings.maxPending);
    }
  }

  function count(event, ms) {
    const e = summary.get(event) || { n: 0, total: 0, max: 0 };
    e.n += 1; e.total += ms; e.max = Math.max(e.max, ms);
    summary.set(event, e);
  }

  const sysEntry = (level, event, data, ts = now(), withActor = false) => ({
    v: 1, ts: iso(ts), ...(withActor ? { login: login || undefined, device: device || undefined } : {}),
    plugin: "orbit", level, event, data,
  });
  const resetHost = () => {
    sink.host = null;
    if ("orbitOwner" in sink) sink.orbitOwner = null;
    sink.configure({});
  };

  const waiting = () => Boolean(flushing || pending.length || summary.size || dropped);

  async function flushPending(active) {
    clearTimer();
    const written = await sink.flush().catch(() => 0);
    if (!active() || !waiting()) return written;
    return written + await sink.flush().catch(() => 0);
  }

  async function drain(owns) {
    const current = binding, active = () => current === binding && owns();
    if (!active()) return 0;
    try { return await flushPending(active); } finally { if (active()) resetHost(); }
  }

  function noteWriteFailure(error, month) {
    if (error?.code === DIAGNOSTICS_FULL_CODE) {
      if (fullMonth === month) return;
      fullMonth = month;
      remember(sysEntry("warn", "diagnostics.file-full", { month }));
      return;
    }
    remember(sysEntry("warn", "diagnostics.write-failed", scrubDeep(errorFields(error), scrub)));
  }

  async function writeWith(fn, batch, requeueOnTransient = false) {
    if (!fn || !batch.length) return 0;
    const byMonth = new Map();
    for (const entry of batch) {
      const month = monthOf(Date.parse(entry.ts) || now());
      let g = byMonth.get(month);
      if (!g) byMonth.set(month, (g = { text: "", records: [] }));
      g.text += `${JSON.stringify(entry)}\n`;
      g.records.push(entry);
    }
    let written = 0;
    for (const [month, { text, records }] of byMonth) {
      try {
        const n = await withinDeadline(() => fn(month, text, records), settings.writeDeadlineMs);
        written += Number.isInteger(n) ? n : records.length;
      } catch (error) {
        noteWriteFailure(error, month);
        const permanent = error?.code === DIAGNOSTICS_FULL_CODE || error?.code === DIAGNOSTICS_WRITE_TIMEOUT_CODE;
        if (requeueOnTransient && !permanent && fn === writer) {
          for (const rec of records) {
            if (URGENT_LEVELS.includes(rec.level) && !retried.has(rec)) {
              retried.add(rec);
              keep(rec);
            }
          }
        }
      }
    }
    return written;
  }

  const sink = {
    version: SINK_VERSION,
    settings,
    capacity,
    push(record) {
      const level = LEVELS.includes(record?.level) ? record.level : "info";
      const rawBuild = record?.build || defaultSuiteBuild();
      const build = rawBuild ? cut(String(rawBuild), 64) : undefined;
      if (build) latestBuild = build;
      const ms = Number.isFinite(record?.ms) ? Math.round(record.ms) : undefined;
      const fastPerf = level === "perf" && !record?.keep && (ms || 0) < settings.slowMs;
      const entry = {
        v: 1, ts: iso(now()), login: login || undefined, device: device || undefined,
        plugin: cut(String(record?.plugin || "orbit"), 40), build, level, event: cut(String(record?.event || "event"), 80),
      };
      if (typeof record?.version === "string" && record.version && record.version !== build) entry.version = cut(record.version, 64);
      if (ms !== undefined) entry.ms = ms;
      if (record?.data !== undefined && !fastPerf) entry.data = scrubDeep(clean(record.data), scrub);
      counts[level] += 1;
      remember(entry);
      if (level === "error" || level === "warn") { keep(entry); schedule(settings.urgentMs); }
      else if (level === "perf") {
        if (!fastPerf) { keep(entry); schedule(settings.flushMs); }
        else count(entry.event, ms || 0);
      } else if (record?.keep) {
        if (record.keep === LOCAL_TIER) localTierRecords.add(entry);
        keep(entry);
        schedule(settings.flushMs);
      }
      return entry;
    },
    configure({ login: actor, device: id, write, writePerf, shared, base, host } = {}) {
      binding++;
      login = typeof actor === "string" ? actor.trim().slice(0, 40) : "";
      device = typeof id === "string" ? id.slice(0, 8) : "";
      writer = typeof write === "function" ? write : null;
      perfWriter = typeof writePerf === "function" ? writePerf : null;
      sharedMode = Boolean(shared || perfWriter);
      if (host !== undefined) sink.host = host || null;
      if (typeof base === "string" && base) {
        scrub = redactor(base, home);
        for (const entry of [...pending, ...ringRecords()]) if (entry.data !== undefined) entry.data = scrubDeep(entry.data, scrub);
      }
      for (const entry of pending) { if (login) entry.login ??= login; entry.device ??= device || undefined; }
      if (writable()) {
        offQuit ||= require("./quit").onQuit(app, () => waiting() ? flushPending(writable) : null);
        schedule(settings.urgentMs);
      } else {
        offQuit?.();
        offQuit = null;
        clearTimer();
      }
    },
    configured: () => writable(),
    attach(plugin) {
      const name = String(plugin);
      attachments.set(name, (attachments.get(name) || 0) + 1);
      sleepDetector ||= createSleepGuard();
    },
    async detach(plugin) {
      const name = String(plugin), n = attachments.get(name) || 0;
      if (n > 1) attachments.set(name, n - 1); else attachments.delete(name);
      if (attachments.size) return;
      sleepDetector?.stop?.(); sleepDetector = null;
      await drain(() => !attachments.size);
      if (!attachments.size && !writable()) latestBuild = defaultSuiteBuild();
    },
    sleptWithin: ms => (sleepDetector ? sleepDetector(Number(ms) || 0) : false),
    detachHost: host => drain(() => !host || (sink.host || sink.orbitOwner) === host),
    async flush({ includePerf = false } = {}) {
      if (flushing) return flushing;
      if (!writable() || (!pending.length && !summary.size && !dropped)) return 0;
      clearTimer();
      flushing = (async () => {
        const time = now(), waiting = pending.splice(0), localWriter = perfWriter;
        if (summary.size) {
          const data = {};
          for (const [ev, e] of summary) data[ev] = { n: e.n, total: Math.round(e.total), max: Math.round(e.max) };
          summary.clear();
          const summaryBuild = waiting.find(r => r?.build)?.build || latestBuild || defaultSuiteBuild();
          const rec = sysEntry("perf", "perf.summary", data, time, true);
          if (summaryBuild) rec.build = summaryBuild;
          waiting.push(rec);
        }
        const thinned = thin(waiting);
        for (const e of thinned) if (e.event === "perf.summary") e.data = clean(e.data);
        let sharedQueue = [];
        const localQueue = [];
        if (perfWriter || sharedMode) {
          for (const e of thinned) {
            if (e.level === "perf" || localTierRecords.has(e)) {
              if (perfWriter) localQueue.push(e);
              if (includePerf && writer) sharedQueue.push(e);
            } else sharedQueue.push(e);
          }
        } else if (writer) sharedQueue = thinned;
        let writtenShared = 0, writtenLocal = 0;
        if (writer && (sharedQueue.length || dropped)) {
          const { batch, droppedCount } = capWithSummary(sharedQueue, settings.maxPerFlush);
          dropped += droppedCount;
          if (dropped) {
            batch.push(sysEntry("warn", "diagnostics.dropped", { count: dropped }, time, true));
            counts.dropped += dropped; dropped = 0;
          }
          writtenShared = await writeWith(writer, batch, true);
          counts.written += writtenShared;
        }
        if (localWriter && localQueue.length) {
          const { batch, droppedCount } = capWithSummary(localQueue, settings.maxPerFlush);
          if (droppedCount) counts.dropped += droppedCount;
          writtenLocal = await writeWith(localWriter, batch, false);
          counts.writtenLocal += writtenLocal;
        }
        return writtenShared + writtenLocal;
      })();
      try { return await flushing; }
      finally {
        flushing = null;
        schedule(pending.some(r => URGENT_LEVELS.includes(r.level)) ? settings.urgentMs : settings.flushMs);
      }
    },
    exportToShared: () => sink.flush({ includePerf: true }),
    recent(limit = 100, filter = {}) {
      const since = filter.since ? Date.parse(filter.since) : NaN;
      const wanted = Math.max(1, Math.min(Number(limit) || 100, capacity)), rows = [];
      for (let i = ringLength - 1; i >= 0 && rows.length < wanted; i--) {
        const e = ringSlots[(ringStart + i) % capacity];
        if ((!filter.level || e.level === filter.level) && (!filter.plugin || e.plugin === filter.plugin)
          && (!filter.event || e.event.startsWith(filter.event)) && (!Number.isFinite(since) || Date.parse(e.ts) >= since)) rows.push(e);
      }
      return rows.reverse();
    },
    stats: () => ({
      ...counts, pending: pending.length, summarized: summary.size, plugins: [...attachments.keys()],
      configured: writable(), localPerfConfigured: Boolean(perfWriter), capacity,
      full: fullMonth && fullMonth === monthOf(now()) ? fullMonth : null,
    }),
  };

  Object.defineProperty(sink, DIAG_STATE, {
    enumerable: false, configurable: false,
    value: {
      get ring() { return ringRecords(); }, pending, summary, get plugins() { return new Set(attachments.keys()); }, counts, clearTimer,
      seedFromLegacy(oldSink) {
        if (!oldSink || typeof oldSink !== "object") return;
        try {
          for (const e of oldSink.recent?.(capacity) || []) remember(e);
          for (const p of oldSink.stats?.()?.plugins || []) attachments.set(String(p), (attachments.get(String(p)) || 0) + 1);
        } catch {}
      },
    },
  });
  return sink;
}

function sinkOf(app) {
  const holder = app && typeof app === "object" ? app : null;
  const existing = holder?.orbitDiagnostics;
  if (existing && Number(existing.version) >= SINK_VERSION) return existing;
  const sink = createSink({ app });
  if (existing && typeof existing === "object") {
    sink[DIAG_STATE].seedFromLegacy(existing);
    if (existing.orbitOwner) sink.orbitOwner = existing.orbitOwner;
    if (existing.host) sink.host = existing.host;
  }
  if (holder) {
    try { Object.defineProperty(holder, "orbitDiagnostics", { value: sink, configurable: true, writable: true }); }
    catch { holder.orbitDiagnostics = sink; }
  }
  return sink;
}

function createLogger(app, { plugin, build } = {}) {
  const sink = sinkOf(app), name = String(plugin || "orbit");
  const declaredBuild = typeof build === "string" && build ? build : undefined;
  const recordBuild = defaultSuiteBuild() || declaredBuild;
  const pluginVersion = declaredBuild && declaredBuild !== recordBuild ? declaredBuild : undefined;
  sink.attach(name);
  const sinkKeepsLocal = typeof sink.sleptWithin === "function";
  const ownSleepGuard = sinkKeepsLocal ? null : sleepGuard();
  const slept = ms => (ownSleepGuard ? ownSleepGuard(ms) : sink.sleptWithin(ms));
  let disposed = false;

  const push = (level, event, extra = {}) =>
    (level === "perf" && slept(Number(extra.ms) || 0) ? null : sink.push({ plugin: name, build: recordBuild, version: pluginVersion, level, event, ...extra }));
  const info = (event, data, { keep = false } = {}) => push("info", event, { data, keep: keep === LOCAL_TIER && !sinkKeepsLocal ? false : keep });

  return {
    sink, info,
    local: (event, data) => info(event, data, { keep: LOCAL_TIER }),
    warn: (event, data) => push("warn", event, { data }),
    error: (event, error, data) => push("error", event, { data: data === undefined ? { error: errorFields(error) } : { ...clean(data), error: errorFields(error) } }),
    perf: (event, ms, data, { keep = false } = {}) => push("perf", event, { ms, data, keep }),
    span(event, data, { keep = false } = {}) {
      const start = typeof performance !== "undefined" && performance.now ? performance.now() : now();
      let ended = false;
      return {
        end(extra) {
          if (ended) return 0;
          ended = true;
          const ms = (typeof performance !== "undefined" && performance.now ? performance.now() : now()) - start;
          push("perf", event, { ms, data: extra === undefined ? data : { ...data, ...extra }, keep });
          return ms;
        },
      };
    },
    async time(event, work, data) {
      const span = this.span(event, data);
      try { return await work(); }
      catch (error) { this.error(`${event}.failed`, error, data); throw error; }
      finally { span.end(); }
    },
    async dispose() {
      if (disposed) return;
      disposed = true;
      ownSleepGuard?.stop?.();
      await sink.detach(name);
    },
  };
}

const safeSegment = (value, fallback) => String(value || "").trim().replace(/[^a-zA-Z0-9._-]+/g, "_").replace(/^_+|_+$/g, "") || fallback;

function diagnosticsFile(month, login, device) {
  if (!MONTH.test(String(month))) throw new Error(`Invalid diagnostics month ${month}.`);
  return login ? `${month}/${safeSegment(login, "user")}--${safeSegment(device, "device")}.jsonl` : `diagnostics/${month}.jsonl`;
}

const utf8Length = text => (typeof Buffer !== "undefined" && typeof Buffer.byteLength === "function" ? Buffer.byteLength(text, "utf8") : new TextEncoder().encode(text).length);

function fileWriter({ adapter, folder, login = "", device = "", check = () => {}, mkdir = async () => {}, remove = path => adapter.remove(path) }) {
  let pruned = "";
  const knownSizes = new Map(), hasIdentity = Boolean(String(login || "").trim());
  const relPathFor = month => (hasIdentity ? diagnosticsFile(month, login, device) : diagnosticsFile(month).slice("diagnostics/".length));

  return async (month, text, given) => {
    const root = folder(), target = `${root}/${relPathFor(month)}`;
    await check(target);
    let size = knownSizes.get(target);
    if (size === undefined) {
      const found = await adapter.exists(target);
      size = !found ? MISSING_FILE : typeof adapter.stat === "function" ? Number((await adapter.stat(target))?.size) || 0 : 0;
    }
    const exists = size !== MISSING_FILE, bytes = Math.max(0, size);
    if (bytes > FILE_BYTES + FILE_URGENT_RESERVE_BYTES) throw Object.assign(new Error("This month's diagnostics file is full."), { code: DIAGNOSTICS_FULL_CODE });
    let parsed = given;
    if (!Array.isArray(parsed)) {
      parsed = [];
      for (const line of String(text).split("\n")) if (line) { try { parsed.push(JSON.parse(line)); } catch {} }
    }
    const urgentOnly = bytes > FILE_BYTES;
    const records = thin(parsed).filter(r => (bytes < PERF_BYTES || r.level !== "perf") && (!urgentOnly || URGENT_LEVELS.includes(r.level)));
    let lines = records.map(r => `${JSON.stringify(r)}\n`).join("");
    if (lines) {
      try {
        if (exists && !knownSizes.has(target) && typeof adapter.read === "function") {
          const previous = await adapter.read(target);
          if (previous && !previous.endsWith("\n")) lines = "\n" + lines;
        }
        if (exists) await adapter.append(target, lines);
        else { await mkdir(target); await adapter.write(target, lines); }
        knownSizes.set(target, bytes + utf8Length(lines));
      } catch (error) { knownSizes.delete(target); throw error; }
    }
    if (pruned !== month && typeof adapter.list === "function" && typeof adapter.remove === "function") {
      pruned = month;
      try {
        const index = Number(month.slice(0, 4)) * 12 + Number(month.slice(5)) - 1 - KEEP_MONTHS;
        const oldest = `${String(Math.floor(index / 12)).padStart(4, "0")}-${String(index % 12 + 1).padStart(2, "0")}`;
        const baseOf = p => p.slice(p.lastIndexOf("/") + 1);
        if (hasIdentity) {
          const ownPrefix = `${safeSegment(login, "user")}--`, ownSuffix = `--${safeSegment(device, "device")}.jsonl`;
          for (const dir of (await adapter.list(root)).folders || []) {
            const folderName = baseOf(dir);
            if (!MONTH.test(folderName) || folderName >= oldest) continue;
            for (const file of (await adapter.list(dir)).files || []) {
              const name = baseOf(file);
              if (name.startsWith(ownPrefix) && name.endsWith(ownSuffix)) { await check(file); await remove(file); }
            }
          }
        } else {
          for (const file of (await adapter.list(root)).files || []) {
            const name = baseOf(file), m = /^(\d{4}-\d{2})\.jsonl$/.exec(name);
            if (m && MONTH.test(m[1]) && m[1] < oldest) { const old = `${root}/${name}`; await check(old); await remove(old); }
          }
        }
      } catch {}
    }
    return records.length;
  };
}

module.exports = {
  SINK_VERSION, DEFAULTS, DIAGNOSTICS_FULL_CODE, DIAGNOSTICS_WRITE_TIMEOUT_CODE, FILE_URGENT_RESERVE_BYTES,
  sinkOf, createSink, createLogger, diagnosticsFile, errorFields, clean, thin, capWithSummary, sleepGuard, fileWriter, FILE_BYTES, KEEP_MONTHS,
};
