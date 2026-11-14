"use strict";

/**
 * Structured diagnostics for Orbit plugins (`V2-ARCH-08`, `V3-33a`, `V3-34`).
 * Routine `perf` and `perf.summary` entries route to the local `writePerf` tier
 * (never polluting shared Git diagnostics unless manually exported via `exportToShared`).
 */

const SINK_VERSION = 2;
const LEVELS = Object.freeze(["error", "warn", "perf", "info"]);
const DEFAULTS = Object.freeze({
  slowMs: 250,
  ringSize: 500,
  flushMs: 30 * 60 * 1000,
  urgentMs: 60 * 1000,
  maxPerFlush: 200,
  maxPending: 1000,
});
const MAX_STRING = 300;
const MAX_MESSAGE = 500;
const MAX_STACK = 2000;
const MAX_DEPTH = 3;
const MAX_ITEMS = 20;
const MAX_KEYS = 30;
const SLOWEST = 3;
const FILE_BYTES = 4 * 1048576;
const PERF_BYTES = 3 * 1048576;
const KEEP_MONTHS = 3;
const SLEEP_MS = 60 * 1000;
const HEARTBEAT_MS = 15 * 1000;
const MONTH = /^\d{4}-(?:0[1-9]|1[0-2])$/;
const DIAG_STATE = Symbol.for("orbit.diagnostics.state.v2");

const now = () => Date.now();
const defaultMonoTicks = () => (typeof performance !== "undefined" && typeof performance.now === "function" ? performance.now() : NaN);
const defaultSuiteBuild = () => (typeof __ORBIT_SUITE_BUILD__ === "string" && __ORBIT_SUITE_BUILD__ ? __ORBIT_SUITE_BUILD__ : undefined);

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
const URL_USER = /\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@?#]+@/gi;
const TOKEN = /\b(?:gh[pousr]_[A-Za-z0-9]{4,}|github_pat_[A-Za-z0-9_]{4,})/g;

function homeDirectory() {
  try {
    const home = require("os").homedir();
    if (typeof home === "string" && home.length > 1) return home;
  } catch { /* Non-Node browser environment. */ }
  try {
    const home = typeof process !== "undefined" ? process.env?.HOME || process.env?.USERPROFILE : "";
    if (typeof home === "string" && home.length > 1) return home;
  } catch { /* Ignore missing process env. */ }
  return "";
}

function tryPowerMonitor() {
  try {
    const electron = require("electron");
    const pm = electron?.powerMonitor || electron?.remote?.powerMonitor;
    if (pm && typeof pm.on === "function") return pm;
  } catch { /* Electron unavailable in pure Node tests or mobile webview. */ }
  return null;
}

function redactor(base, home) {
  const pairs = [];
  for (const [p, mark] of [[base, "<vault>"], [home, "~"]]) {
    if (typeof p !== "string" || p.length < 2) continue;
    const trimmed = p.replace(/[\\/]+$/, "");
    for (const form of new Set([trimmed, trimmed.replace(/\\/g, "/")])) {
      if (form.length > 1) pairs.push([form, mark]);
    }
  }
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
    for (const [key, item] of Object.entries(value)) out[key] = scrubDeep(item, scrub);
    return out;
  }
  return value;
}

const iso = time => new Date(time).toISOString();
const monthOf = time => iso(time).slice(0, 7);
const cut = (value, limit) => (value.length > limit ? `${value.slice(0, limit - 1)}…` : value);

function errorFields(error) {
  if (!error || typeof error !== "object") return { message: cut(String(error), MAX_MESSAGE) };
  const fields = {
    name: cut(String(error.name || "Error"), 60),
    message: cut(String(error.message || ""), MAX_MESSAGE),
  };
  if (error.code !== undefined) fields.code = cut(String(error.code), 60);
  if (typeof error.stack === "string") fields.stack = cut(error.stack, MAX_STACK);
  return fields;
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
    const result = {};
    for (const [key, item] of Object.entries(value).slice(0, MAX_KEYS)) {
      const copy = clean(item, depth + 1);
      if (copy !== undefined) result[cut(key, 60)] = copy;
    }
    return result;
  }
  return cut(String(value), MAX_STRING);
}

/**
 * Thins perf records per flush/event to keep at most `SLOWEST` perf records and rolls
 * remaining perf entries into a single `perf.summary` entry.
 */
function thin(records) {
  const byEvent = new Map();
  const kept = new Set();
  const summaries = [];
  for (const record of records) {
    if (record?.level !== "perf") continue;
    if (record.event === "perf.summary") { summaries.push(record); continue; }
    if (!byEvent.has(record.event)) byEvent.set(record.event, []);
    byEvent.get(record.event).push(record);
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
  for (const summary of summaries) {
    for (const [event, entry] of Object.entries(summary.data || {})) count(event, entry || {});
  }
  for (const [event, list] of byEvent) {
    const slowest = [...list].sort((a, b) => (b.ms || 0) - (a.ms || 0)).slice(0, SLOWEST);
    for (const record of slowest) kept.add(record);
    for (const record of list) {
      if (!kept.has(record)) count(event, { n: 1, total: record.ms || 0, max: record.ms || 0, slow: 1 });
    }
  }
  const out = records.filter(record => record?.level !== "perf" || kept.has(record));
  const from = summaries.at(-1) || records.at(-1);
  const summaryBuild = from?.build || records.find(r => r?.build)?.build || defaultSuiteBuild();
  if (data) {
    const summaryEntry = {
      v: 1,
      ts: from.ts,
      device: from.device,
      plugin: "orbit",
      level: "perf",
      event: "perf.summary",
      data,
    };
    if (summaryBuild) summaryEntry.build = summaryBuild;
    if (from.login) summaryEntry.login = from.login;
    out.push(summaryEntry);
  }
  return out;
}

/**
 * Limits a batch cleanly to `limit` items while always reserving a slot for `perf.summary`
 * so summary stats are never clipped by `maxPerFlush` (`V3-33a`).
 */
function capWithSummary(records, limit) {
  if (records.length <= limit) return { batch: records, droppedCount: 0 };
  const summaries = records.filter(r => r?.level === "perf" && r?.event === "perf.summary");
  const lastSummary = summaries.at(-1) || null;
  const regular = records.filter(r => !(r?.level === "perf" && r?.event === "perf.summary"));
  const cap = Math.max(0, limit - (lastSummary ? 1 : 0));
  const batch = regular.slice(0, cap);
  if (lastSummary) batch.push(lastSummary);
  const droppedCount = Math.max(0, records.length - batch.length);
  return { batch, droppedCount };
}

/**
 * Detects whether a perf measurement spanned system sleep, covering both Linux/Windows
 * wall-vs-monotonic clock drift and macOS `mach_continuous_time()` via Electron `powerMonitor`
 * suspend/resume events plus a wall-clock interval heartbeat (`V3-34`).
 */
function sleepGuard(wallClock = now, ticks = defaultMonoTicks, options = {}) {
  const sleepMs = Number.isFinite(options?.sleepMs) && options.sleepMs > 0 ? options.sleepMs : SLEEP_MS;
  const isCustomClock = wallClock !== now || ticks !== defaultMonoTicks;
  const pm = options?.powerMonitor !== undefined ? options.powerMonitor : (!isCustomClock ? tryPowerMonitor() : null);

  let wall = wallClock();
  let mono = ticks();
  let lastBeatWall = wall;
  let sleep = null;
  let suspendAt = NaN;
  let intervalId = null;

  const markSleep = (until, gap) => {
    const effective = Math.max(sleepMs, Number(gap) || 0);
    if (!sleep || until >= sleep.until) {
      sleep = { until, ms: effective };
    }
  };

  const onSuspend = () => { suspendAt = wallClock(); };
  const onResume = () => {
    const resumed = wallClock();
    const gap = Number.isFinite(suspendAt) ? resumed - suspendAt : sleepMs;
    suspendAt = NaN;
    markSleep(resumed, gap);
  };

  if (pm && typeof pm.on === "function") {
    try {
      pm.on("suspend", onSuspend);
      pm.on("resume", onResume);
    } catch { /* Ignore non-standard EventEmitter implementations. */ }
  }

  const enableHeartbeat = options?.heartbeat ?? !isCustomClock;
  if (enableHeartbeat && typeof setInterval === "function") {
    const beatMs = Number.isFinite(options?.heartbeatMs) && options.heartbeatMs > 0 ? options.heartbeatMs : HEARTBEAT_MS;
    intervalId = setInterval(() => {
      const current = wallClock();
      const jumped = current - lastBeatWall;
      if (jumped >= beatMs + sleepMs) markSleep(current, jumped - beatMs);
      lastBeatWall = current;
    }, beatMs);
    intervalId?.unref?.();
  }

  const guard = ms => {
    const nextWall = wallClock();
    const nextMono = ticks();
    const gap = (nextWall - wall) - (nextMono - mono);
    if (gap >= sleepMs) markSleep(nextWall, gap);
    const beatJump = nextWall - lastBeatWall;
    if (!intervalId && !isCustomClock && beatJump >= HEARTBEAT_MS + sleepMs) {
      markSleep(nextWall, beatJump - HEARTBEAT_MS);
    }
    wall = nextWall;
    mono = nextMono;
    lastBeatWall = nextWall;
    return Boolean(sleep) && ms >= sleep.ms && nextWall - ms <= sleep.until - sleep.ms;
  };

  guard.stop = () => {
    if (intervalId !== null) {
      clearInterval(intervalId);
      intervalId = null;
    }
    if (pm && typeof pm.removeListener === "function") {
      try {
        pm.removeListener("suspend", onSuspend);
        pm.removeListener("resume", onResume);
      } catch { /* Ignore cleanup failure. */ }
    } else if (pm && typeof pm.off === "function") {
      try {
        pm.off("suspend", onSuspend);
        pm.off("resume", onResume);
      } catch { /* Ignore cleanup failure. */ }
    }
  };

  return guard;
}

function createSink(options = {}) {
  const settings = { ...DEFAULTS, ...options };
  const ring = [];
  const pending = [];
  const summary = new Map();
  const plugins = new Set();

  let writer = null;
  let perfWriter = null;
  let sharedMode = false;
  let device = "";
  let login = "";
  let timer = null;
  let timerAt = 0;
  let flushing = null;
  let dropped = 0;
  let latestBuild = defaultSuiteBuild();
  const home = homeDirectory();
  let scrub = redactor("", home);
  let counts = { error: 0, warn: 0, perf: 0, info: 0, written: 0, writtenLocal: 0, dropped: 0 };

  function clearTimer() {
    if (timer) clearTimeout(timer);
    timer = null;
    timerAt = 0;
  }

  function hasWriterForPending() {
    if (writer || perfWriter) return true;
    return false;
  }

  function schedule(delay) {
    if (!hasWriterForPending() || (!pending.length && !summary.size)) return;
    const at = now() + delay;
    if (timer && timerAt <= at) return;
    if (timer) clearTimeout(timer);
    timerAt = at;
    timer = setTimeout(() => {
      timer = null;
      timerAt = 0;
      void sink.flush();
    }, delay);
    timer?.unref?.();
  }

  function remember(record) {
    ring.push(record);
    if (ring.length > settings.ringSize) ring.splice(0, ring.length - settings.ringSize);
  }

  function keep(record) {
    pending.push(record);
    if (pending.length > settings.maxPending) {
      dropped += pending.length - settings.maxPending;
      pending.splice(0, pending.length - settings.maxPending);
    }
  }

  function count(event, ms) {
    const entry = summary.get(event) || { n: 0, total: 0, max: 0 };
    entry.n += 1;
    entry.total += ms;
    entry.max = Math.max(entry.max, ms);
    summary.set(event, entry);
  }

  async function writeWith(fn, batch) {
    if (!fn || !batch.length) return 0;
    const byMonth = new Map();
    for (const entry of batch) {
      const month = monthOf(Date.parse(entry.ts) || now());
      byMonth.set(month, `${byMonth.get(month) || ""}${JSON.stringify(entry)}\n`);
    }
    let written = 0;
    for (const [month, text] of byMonth) {
      try {
        const countWritten = await fn(month, text);
        written += Number.isInteger(countWritten) ? countWritten : text.split("\n").length - 1;
      } catch (error) {
        remember({
          v: 1,
          ts: iso(now()),
          plugin: "orbit",
          level: "warn",
          event: "diagnostics.write-failed",
          data: scrubDeep(errorFields(error), scrub),
        });
      }
    }
    return written;
  }

  const sink = {
    version: SINK_VERSION,
    settings,

    push(record) {
      const level = LEVELS.includes(record?.level) ? record.level : "info";
      const time = now();
      const rawBuild = record?.build || defaultSuiteBuild();
      const build = rawBuild ? cut(String(rawBuild), 64) : undefined;
      if (build) latestBuild = build;
      const entry = {
        v: 1,
        ts: iso(time),
        login: login || undefined,
        device: device || undefined,
        plugin: cut(String(record?.plugin || "orbit"), 40),
        build,
        level,
        event: cut(String(record?.event || "event"), 80),
      };
      if (Number.isFinite(record?.ms)) entry.ms = Math.round(record.ms);
      if (record?.data !== undefined) entry.data = scrubDeep(clean(record.data), scrub);
      counts[level] += 1;
      remember(entry);
      if (level === "error" || level === "warn") {
        keep(entry);
        schedule(settings.urgentMs);
      } else if (level === "perf") {
        if ((entry.ms || 0) >= settings.slowMs) {
          keep(entry);
          schedule(settings.flushMs);
        } else {
          count(entry.event, entry.ms || 0);
        }
      } else if (record?.keep) {
        keep(entry);
        schedule(settings.flushMs);
      }
      return entry;
    },

    configure({ login: actor, device: id, write, writePerf, shared, base, host } = {}) {
      login = typeof actor === "string" ? actor.trim().slice(0, 40) : "";
      device = typeof id === "string" ? id.slice(0, 8) : "";
      writer = typeof write === "function" ? write : null;
      perfWriter = typeof writePerf === "function" ? writePerf : null;
      sharedMode = Boolean(shared || perfWriter);
      if (host !== undefined) sink.host = host || null;
      if (typeof base === "string" && base) {
        scrub = redactor(base, home);
        for (const entry of [...pending, ...ring]) {
          if (entry.data !== undefined) entry.data = scrubDeep(entry.data, scrub);
        }
      }
      for (const entry of pending) {
        if (login) entry.login ??= login;
        entry.device ??= device || undefined;
      }
      if (hasWriterForPending()) schedule(settings.urgentMs);
      else clearTimer();
    },

    configured() { return !!(writer || perfWriter); },
    attach(plugin) { plugins.add(String(plugin)); },

    async detach(plugin) {
      plugins.delete(String(plugin));
      if (!plugins.size) {
        clearTimer();
        try {
          await sink.flush();
        } finally {
          if (!plugins.size) {
            sink.host = null;
            if ("orbitOwner" in sink) sink.orbitOwner = null;
            sink.configure({});
            latestBuild = defaultSuiteBuild();
          }
        }
      }
    },

    async detachHost(host) {
      if (host && sink.host && sink.host !== host && sink.orbitOwner && sink.orbitOwner !== host) return 0;
      clearTimer();
      const flushed = await sink.flush().catch(() => 0);
      if (!host || sink.host === host || sink.orbitOwner === host) {
        sink.host = null;
        if ("orbitOwner" in sink) sink.orbitOwner = null;
        sink.configure({});
      }
      return flushed;
    },

    async flush({ includePerf = false } = {}) {
      if (flushing) return flushing;
      if (!hasWriterForPending() || (!pending.length && !summary.size && !dropped)) return 0;
      flushing = (async () => {
        const time = now();
        const waiting = pending.splice(0);
        if (summary.size) {
          const data = {};
          for (const [event, entry] of summary) {
            data[event] = { n: entry.n, total: Math.round(entry.total), max: Math.round(entry.max) };
          }
          summary.clear();
          const summaryBuild = waiting.find(r => r?.build)?.build || latestBuild || defaultSuiteBuild();
          const summaryRecord = {
            v: 1,
            ts: iso(time),
            login: login || undefined,
            device: device || undefined,
            plugin: "orbit",
            level: "perf",
            event: "perf.summary",
            data,
          };
          if (summaryBuild) summaryRecord.build = summaryBuild;
          waiting.push(summaryRecord);
        }

        const thinned = thin(waiting);
        for (const entry of thinned) {
          if (entry.event === "perf.summary") entry.data = clean(entry.data);
        }

        let sharedQueue = [];
        let localQueue = [];
        if (perfWriter || sharedMode) {
          for (const entry of thinned) {
            if (entry.level === "perf") {
              if (perfWriter) localQueue.push(entry);
              if (includePerf && writer) sharedQueue.push(entry);
            } else {
              sharedQueue.push(entry);
            }
          }
        } else if (writer) {
          sharedQueue = thinned;
        }

        let writtenShared = 0;
        let writtenLocal = 0;

        if (writer && (sharedQueue.length || dropped)) {
          const { batch, droppedCount } = capWithSummary(sharedQueue, settings.maxPerFlush);
          dropped += droppedCount;
          if (dropped) {
            batch.push({
              v: 1,
              ts: iso(time),
              login: login || undefined,
              device: device || undefined,
              plugin: "orbit",
              level: "warn",
              event: "diagnostics.dropped",
              data: { count: dropped },
            });
            counts.dropped += dropped;
            dropped = 0;
          }
          writtenShared = await writeWith(writer, batch);
          counts.written += writtenShared;
        }

        if (perfWriter && localQueue.length) {
          const { batch, droppedCount } = capWithSummary(localQueue, settings.maxPerFlush);
          if (droppedCount) counts.dropped += droppedCount;
          writtenLocal = await writeWith(perfWriter, batch);
          counts.writtenLocal += writtenLocal;
        }

        return writtenShared + writtenLocal;
      })();
      try { return await flushing; } finally { flushing = null; }
    },

    async exportToShared() {
      return sink.flush({ includePerf: true });
    },

    recent(limit = 100, filter = {}) {
      const since = filter.since ? Date.parse(filter.since) : NaN;
      const rows = ring.filter(entry =>
        (!filter.level || entry.level === filter.level)
        && (!filter.plugin || entry.plugin === filter.plugin)
        && (!filter.event || entry.event.startsWith(filter.event))
        && (!Number.isFinite(since) || Date.parse(entry.ts) >= since));
      return rows.slice(-Math.max(1, Math.min(Number(limit) || 100, settings.ringSize)));
    },

    stats() {
      return {
        ...counts,
        pending: pending.length,
        summarized: summary.size,
        plugins: [...plugins],
        configured: !!(writer || perfWriter),
        localPerfConfigured: !!perfWriter,
      };
    },
  };

  Object.defineProperty(sink, DIAG_STATE, {
    enumerable: false,
    configurable: false,
    value: {
      ring,
      pending,
      summary,
      plugins,
      counts,
      clearTimer,
      seedFromLegacy(oldSink) {
        if (!oldSink || typeof oldSink !== "object") return;
        const legacyState = oldSink[DIAG_STATE];
        if (legacyState) {
          for (const item of legacyState.ring || []) remember(item);
          for (const item of legacyState.pending || []) keep(item);
          for (const [k, v] of legacyState.summary || []) {
            const cur = summary.get(k) || { n: 0, total: 0, max: 0 };
            cur.n += v.n; cur.total += v.total; cur.max = Math.max(cur.max, v.max);
            summary.set(k, cur);
          }
          for (const p of legacyState.plugins || []) plugins.add(p);
          legacyState.clearTimer?.();
          return;
        }
        try {
          for (const entry of oldSink.recent?.(settings.ringSize) || []) remember(entry);
          for (const p of oldSink.stats?.()?.plugins || []) plugins.add(p);
        } catch { /* Ignore incompatible legacy sink inspection errors. */ }
      },
    },
  });

  return sink;
}

/**
 * Returns the app's shared diagnostics sink, transparently upgrading older versions in place (`V3-33a`).
 */
function sinkOf(app) {
  const holder = app && typeof app === "object" ? app : null;
  const existing = holder?.orbitDiagnostics;
  if (existing && Number(existing.version) >= SINK_VERSION) return existing;

  const sink = createSink();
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
  const sink = sinkOf(app);
  const name = String(plugin || "orbit");
  const resolvedBuild = build || defaultSuiteBuild();
  const asleep = sleepGuard();
  sink.attach(name);

  const push = (level, event, extra = {}) =>
    (level === "perf" && asleep(Number(extra.ms) || 0)
      ? null
      : sink.push({ plugin: name, build: resolvedBuild, level, event, ...extra }));

  return {
    sink,
    info(event, data, { keep = false } = {}) { return push("info", event, { data, keep }); },
    warn(event, data) { return push("warn", event, { data }); },
    error(event, error, data) {
      return push("error", event, {
        data: data === undefined ? { error: errorFields(error) } : { ...clean(data), error: errorFields(error) },
      });
    },
    perf(event, ms, data) { return push("perf", event, { ms, data }); },
    span(event, data) {
      const start = typeof performance !== "undefined" && performance.now ? performance.now() : now();
      let ended = false;
      return {
        end(extra) {
          if (ended) return 0;
          ended = true;
          const stop = typeof performance !== "undefined" && performance.now ? performance.now() : now();
          const ms = stop - start;
          push("perf", event, { ms, data: extra === undefined ? data : { ...(data || {}), ...extra } });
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
      asleep.stop?.();
      await sink.detach(name);
    },
  };
}

function safeSegment(value, fallback) {
  const text = String(value || "").trim().replace(/[^a-zA-Z0-9._-]+/g, "_").replace(/^_+|_+$/g, "");
  return text || fallback;
}

/**
 * Formats relative diagnostics path for either per-account monthly folders (`<month>/<login>--<device>.jsonl`)
 * or single-device mode (`diagnostics/<month>.jsonl`).
 */
function diagnosticsFile(month, login, device) {
  if (!MONTH.test(String(month))) throw new Error(`Invalid diagnostics month ${month}.`);
  if (!login) return `diagnostics/${month}.jsonl`;
  return `${month}/${safeSegment(login, "user")}--${safeSegment(device, "device")}.jsonl`;
}

function fileWriter({ adapter, folder, login = "", device = "", check = () => {}, mkdir = async () => {} }) {
  let pruned = "";
  const hasIdentity = Boolean(String(login || "").trim());
  const relPathFor = month => (hasIdentity
    ? diagnosticsFile(month, login, device)
    : diagnosticsFile(month).slice("diagnostics/".length));

  return async (month, text) => {
    const root = folder();
    const target = `${root}/${relPathFor(month)}`;
    await check(target);
    const exists = await adapter.exists(target);
    const size = exists && typeof adapter.stat === "function" ? Number((await adapter.stat(target))?.size) || 0 : 0;
    if (size > FILE_BYTES) throw new Error("This month's diagnostics file is full.");

    const parsed = [];
    for (const line of String(text).split("\n")) {
      if (!line) continue;
      try { parsed.push(JSON.parse(line)); } catch { /* Skip corrupted non-JSON lines. */ }
    }
    const records = thin(parsed).filter(record => size < PERF_BYTES || record.level !== "perf");
    const lines = records.map(record => `${JSON.stringify(record)}\n`).join("");
    if (lines && exists) await adapter.append(target, lines);
    else if (lines) {
      await mkdir(target);
      await adapter.write(target, lines);
    }

    if (pruned !== month && typeof adapter.list === "function" && typeof adapter.remove === "function") {
      pruned = month;
      try {
        const index = Number(month.slice(0, 4)) * 12 + Number(month.slice(5)) - 1 - KEEP_MONTHS;
        const oldest = `${String(Math.floor(index / 12)).padStart(4, "0")}-${String(index % 12 + 1).padStart(2, "0")}`;
        if (hasIdentity) {
          const ownSuffix = `--${safeSegment(device, "device")}.jsonl`;
          const ownPrefix = `${safeSegment(login, "user")}--`;
          const listing = await adapter.list(root);
          for (const dir of listing.folders || []) {
            const folderName = dir.slice(dir.lastIndexOf("/") + 1);
            if (!MONTH.test(folderName) || folderName >= oldest) continue;
            const sub = await adapter.list(dir);
            for (const file of sub.files || []) {
              const name = file.slice(file.lastIndexOf("/") + 1);
              if (!name.startsWith(ownPrefix) || !name.endsWith(ownSuffix)) continue;
              await check(file);
              await adapter.remove(file);
            }
          }
        } else {
          for (const file of (await adapter.list(root)).files || []) {
            const name = file.slice(file.lastIndexOf("/") + 1);
            const match = /^(\d{4}-\d{2})\.jsonl$/.exec(name);
            if (!match || !MONTH.test(match[1]) || match[1] >= oldest) continue;
            const old = `${root}/${name}`;
            await check(old);
            await adapter.remove(old);
          }
        }
      } catch { /* Retry pruning on a subsequent month's first write. */ }
    }

    return records.length;
  };
}

module.exports = {
  SINK_VERSION,
  LEVELS,
  DEFAULTS,
  sinkOf,
  createSink,
  createLogger,
  diagnosticsFile,
  errorFields,
  clean,
  thin,
  capWithSummary,
  sleepGuard,
  fileWriter,
  FILE_BYTES,
  PERF_BYTES,
  KEEP_MONTHS,
};
