"use strict";
// Structured diagnostics that agents can read (Orbit Collab 0.1.0). Every suite plugin reports errors, warnings and slow
// operations as JSON objects, one per line (JSONL), so an agent can find a defect or a slow path across all devices with
// one filter instead of a member's description.
//
// One sink per Obsidian app (`app.orbitDiagnostics`) collects the records of every suite plugin. Each plugin bundles its
// own copy of this module, so the sink is a plain versioned object that any copy can use. The sink keeps the last records
// in memory (a ring that `recent()` returns) and hands the records worth keeping to a writer that the store's owner
// (Orbit Identity) configures; until then they wait in memory. The writer appends them to
// <store>/log/diagnostics/<YYYY-MM>/<login>--<device>.jsonl: one file per device and month, one writer per file, so Git
// merges never meet two writers.
//
// Record (JSONL, schema v1):
//   {"v":1,"ts":"2026-11-09T04:00:00.000Z","login":"yhyfhgs","device":"dd0a0f1d","plugin":"orbit-sync",
//    "build":"0.0.9+2026.11.09-dev.4","level":"perf","event":"sync.cycle","ms":312,"data":{"phase":"merge"}}
// Levels: error and warn are always kept; perf is kept when it took at least `slowMs` (250 ms by default) and is among the
// three slowest records of its event in a flush (SLOWEST), and otherwise counted in the `perf.summary` record of that
// flush; info stays in memory unless `keep: true`.
// The files stay bounded (fileWriter): above three quarters of a month file's size limit only errors, warnings and kept
// info records are written, and the writing device removes its own files of months that ended over three months ago.
// A perf record never includes time the device slept (sleepGuard).
// Privacy: callers MUST NOT pass note text, front matter values, tokens or e-mail addresses. Vault paths, counts, timings,
// error names, messages and stacks are allowed. Strings are cut to 300 characters (messages 500, stacks 2000).
// Before a record is kept, the sink redacts local details that error messages and stacks carry: the vault's absolute path
// becomes `<vault>` (configure's `base`), the home directory `~`, and anything shaped like an e-mail address `<email>`.
// Credentials go too, which a Git error message can carry: the user part of a URL (`https://user:token@host/…`,
// `https://token@host/…`) becomes `<credentials>`, and a GitHub token (`ghp_…`, `gho_…`, `github_pat_…`) `<token>`.

const SINK_VERSION = 1;
const LEVELS = Object.freeze(["error", "warn", "perf", "info"]);
const DEFAULTS = Object.freeze({
  slowMs: 250, // a perf record at or above this many milliseconds is kept on its own
  ringSize: 500, // records kept in memory for recent()
  flushMs: 30 * 60 * 1000, // regular flush while records wait
  urgentMs: 60 * 1000, // flush this soon after an error or a warning
  maxPerFlush: 200, // records written per flush; the rest is counted in one "diagnostics.dropped" record
  maxPending: 1000, // records waiting for a writer; older ones are dropped first
});
const MAX_STRING = 300, MAX_MESSAGE = 500, MAX_STACK = 2000, MAX_DEPTH = 3, MAX_ITEMS = 20, MAX_KEYS = 30;
// Per flush and event the slowest perf records are written, the rest only counted. A device's month file takes perf
// records up to PERF_BYTES and everything else up to FILE_BYTES, so errors and warnings always have room; a device keeps
// its files of the current month and the KEEP_MONTHS before it. A perf record that spans a sleep of the device (the wall
// clock ran SLEEP_MS or more ahead of the monotonic one) is dropped.
const SLOWEST = 3, FILE_BYTES = 4 * 1048576, PERF_BYTES = 3 * 1048576, KEEP_MONTHS = 3, SLEEP_MS = 60 * 1000;
const MONTH = /^\d{4}-(?:0[1-9]|1[0-2])$/;

const now = () => Date.now();
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
// The user part of a URL's authority (everything between `scheme://` and `@`), and GitHub's token shapes (personal,
// OAuth, user, server and refresh tokens, and fine-grained personal tokens), also when a cut string holds only a part.
const URL_USER = /\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@?#]+@/gi, TOKEN = /\b(?:gh[pousr]_[A-Za-z0-9]{4,}|github_pat_[A-Za-z0-9_]{4,})/g;
function homeDirectory() {
  try { const home = require("os").homedir(); if (typeof home === "string" && home.length > 1) return home; } catch { /* No os module. */ }
  try { const home = typeof process !== "undefined" ? process.env?.HOME || process.env?.USERPROFILE : ""; if (typeof home === "string" && home.length > 1) return home; } catch { /* No process. */ }
  return "";
}
// A redactor for strings: each local path (and its forward-slash form) by its placeholder, longest first, then the
// credentials of URLs (before e-mails, which would take `token@host` and the host with it), tokens and e-mails.
function redactor(base, home) {
  const pairs = [];
  for (const [path, mark] of [[base, "<vault>"], [home, "~"]]) {
    if (typeof path !== "string" || path.length < 2) continue;
    const trimmed = path.replace(/[\\/]+$/, "");
    for (const form of new Set([trimmed, trimmed.replace(/\\/g, "/")])) if (form.length > 1) pairs.push([form, mark]);
  }
  pairs.sort((a, b) => b[0].length - a[0].length);
  return text => {
    let out = text;
    for (const [path, mark] of pairs) if (out.includes(path)) out = out.split(path).join(mark);
    if (out.includes("@")) out = out.replace(URL_USER, "$1<credentials>@");
    if (out.includes("_")) out = out.replace(TOKEN, "<token>");
    return out.includes("@") ? out.replace(EMAIL, "<email>") : out;
  };
}
// Applies `scrub` to every string of a cleaned value (clean() output: plain JSON within the size limits).
function scrubDeep(value, scrub) {
  if (typeof value === "string") return scrub(value);
  if (Array.isArray(value)) return value.map(item => scrubDeep(item, scrub));
  if (value && typeof value === "object") { const out = {}; for (const [key, item] of Object.entries(value)) out[key] = scrubDeep(item, scrub); return out; }
  return value;
}
const iso = time => new Date(time).toISOString();
const monthOf = time => iso(time).slice(0, 7);
const cut = (value, limit) => (value.length > limit ? `${value.slice(0, limit - 1)}…` : value);

// A JSON-safe copy of `value` within the size limits above.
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
function errorFields(error) {
  if (!error || typeof error !== "object") return { message: cut(String(error), MAX_MESSAGE) };
  const fields = { name: cut(String(error.name || "Error"), 60), message: cut(String(error.message || ""), MAX_MESSAGE) };
  if (error.code !== undefined) fields.code = cut(String(error.code), 60);
  if (typeof error.stack === "string") fields.stack = cut(error.stack, MAX_STACK);
  return fields;
}

// The records worth writing of one flush: every record that is not a perf record, of each event the SLOWEST perf
// records, and one `perf.summary` that also counts the perf records left out ({n, total, max, slow: how many of them
// were at or above slowMs}). The order of the kept records stays; applying it twice changes nothing.
function thin(records) {
  const byEvent = new Map(), kept = new Set(), summaries = [];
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
    sum.n += Number(entry.n) || 0; sum.total += Number(entry.total) || 0; sum.max = Math.max(sum.max, Number(entry.max) || 0);
    if (entry.slow || sum.slow) sum.slow = (sum.slow || 0) + (Number(entry.slow) || 0);
  };
  for (const summary of summaries) for (const [event, entry] of Object.entries(summary.data || {})) count(event, entry || {});
  for (const [event, list] of byEvent) {
    const slowest = [...list].sort((a, b) => (b.ms || 0) - (a.ms || 0)).slice(0, SLOWEST);
    for (const record of slowest) kept.add(record);
    for (const record of list) if (!kept.has(record)) count(event, { n: 1, total: record.ms || 0, max: record.ms || 0, slow: 1 });
  }
  const out = records.filter(record => record?.level !== "perf" || kept.has(record));
  const from = summaries.at(-1) || records.at(-1);
  if (data) out.push({ v: 1, ts: from.ts, login: from.login, device: from.device, plugin: "orbit", level: "perf", event: "perf.summary", data });
  return out;
}

// Whether a perf record of `ms` milliseconds, ending now, spans a sleep of the device. Between two calls a sleep shows as
// the wall clock running ahead of the monotonic one (performance.now stands still while macOS or Linux sleeps; where it
// does not, as on Windows, nothing is detected). A caller that measured with the wall clock (Date.now) across the sleep
// reports a duration at least as long as the sleep, from before it began: that record says nothing about the code.
function sleepGuard(wallClock = now, ticks = () => (typeof performance !== "undefined" && performance.now ? performance.now() : NaN)) {
  let wall = wallClock(), mono = ticks(), sleep = null;
  return ms => {
    const nextWall = wallClock(), nextMono = ticks(), gap = (nextWall - wall) - (nextMono - mono);
    if (gap >= SLEEP_MS) sleep = { until: nextWall, ms: gap };
    wall = nextWall; mono = nextMono;
    return Boolean(sleep) && ms >= sleep.ms && nextWall - ms <= sleep.until - sleep.ms;
  };
}

// The shared sink of an app, created by the first plugin that asks for it.
function sinkOf(app) {
  const holder = app && typeof app === "object" ? app : null;
  const existing = holder?.orbitDiagnostics;
  if (existing && existing.version === SINK_VERSION) return existing;
  const sink = createSink();
  if (holder && !existing) {
    try { Object.defineProperty(holder, "orbitDiagnostics", { value: sink, configurable: true, writable: true }); }
    catch { holder.orbitDiagnostics = sink; }
  }
  return sink;
}

function createSink(options = {}) {
  const settings = { ...DEFAULTS, ...options };
  const ring = [], pending = [], summary = new Map(), plugins = new Set();
  let writer = null, identity = { login: "", device: "" }, timer = null, timerAt = 0, flushing = null, dropped = 0;
  const home = homeDirectory();
  let scrub = redactor("", home);
  let counts = { error: 0, warn: 0, perf: 0, info: 0, written: 0, dropped: 0 };

  function schedule(delay) {
    if (!writer || !pending.length && !summary.size) return;
    const at = now() + delay;
    if (timer && timerAt <= at) return;
    if (timer) clearTimeout(timer);
    timerAt = at;
    timer = setTimeout(() => { timer = null; timerAt = 0; void sink.flush(); }, delay);
    timer?.unref?.();
  }
  function remember(record) {
    ring.push(record);
    if (ring.length > settings.ringSize) ring.splice(0, ring.length - settings.ringSize);
  }
  function keep(record) {
    pending.push(record);
    if (pending.length > settings.maxPending) { dropped += pending.length - settings.maxPending; pending.splice(0, pending.length - settings.maxPending); }
  }
  function count(event, ms) {
    const entry = summary.get(event) || { n: 0, total: 0, max: 0 };
    entry.n += 1; entry.total += ms; entry.max = Math.max(entry.max, ms);
    summary.set(event, entry);
  }

  const sink = {
    version: SINK_VERSION,
    settings,
    // Adds one record. `record` holds plugin, build, level, event and optionally ms, data and keep.
    push(record) {
      const level = LEVELS.includes(record?.level) ? record.level : "info";
      const time = now();
      const entry = { v: 1, ts: iso(time), login: identity.login || undefined, device: identity.device || undefined,
        plugin: cut(String(record?.plugin || "orbit"), 40), build: record?.build ? cut(String(record.build), 64) : undefined,
        level, event: cut(String(record?.event || "event"), 80) };
      if (Number.isFinite(record?.ms)) entry.ms = Math.round(record.ms);
      if (record?.data !== undefined) entry.data = scrubDeep(clean(record.data), scrub);
      counts[level] += 1;
      remember(entry);
      if (level === "error" || level === "warn") { keep(entry); schedule(settings.urgentMs); }
      else if (level === "perf") {
        if (entry.ms >= settings.slowMs) { keep(entry); schedule(settings.flushMs); }
        else count(entry.event, entry.ms || 0);
      } else if (record?.keep) { keep(entry); schedule(settings.flushMs); }
      return entry;
    },
    // The store's owner tells the sink who this device is and how to append lines for a month:
    // write(month, text) appends `text` (JSONL lines, each ending in "\n") to that month's file of this device.
    // `base` (optional) is the vault's absolute path (adapter.getBasePath()), redacted from records as `<vault>`.
    configure({ login, device, write, base } = {}) {
      identity = { login: typeof login === "string" ? login : "", device: typeof device === "string" ? device.slice(0, 8) : "" };
      writer = typeof write === "function" ? write : null;
      if (typeof base === "string" && base) {
        scrub = redactor(base, home);
        // Records kept before the vault was known are redacted again.
        for (const entry of [...pending, ...ring]) if (entry.data !== undefined) entry.data = scrubDeep(entry.data, scrub);
      }
      for (const entry of pending) { entry.login ??= identity.login || undefined; entry.device ??= identity.device || undefined; }
      schedule(settings.urgentMs);
    },
    configured() { return !!writer; },
    attach(plugin) { plugins.add(String(plugin)); },
    // The last plugin that detaches flushes what waits; the sink stays for the next one.
    async detach(plugin) {
      plugins.delete(String(plugin));
      if (!plugins.size) { if (timer) clearTimeout(timer); timer = null; timerAt = 0; await sink.flush(); }
    },
    // Writes the waiting records (and the perf summary) through the writer. Never throws.
    async flush() {
      if (flushing) return flushing;
      if (!writer || !pending.length && !summary.size && !dropped) return 0;
      flushing = (async () => {
        const time = now(), waiting = pending.splice(0);
        if (summary.size) {
          const data = {};
          for (const [event, entry] of summary) data[event] = { n: entry.n, total: Math.round(entry.total), max: Math.round(entry.max) };
          summary.clear();
          waiting.push({ v: 1, ts: iso(time), login: identity.login || undefined, device: identity.device || undefined,
            plugin: "orbit", level: "perf", event: "perf.summary", data });
        }
        // Of each event only the slowest perf records are written, so slow paths never crowd out errors.
        const all = thin(waiting), batch = all.slice(0, settings.maxPerFlush);
        for (const entry of batch) if (entry.event === "perf.summary") entry.data = clean(entry.data);
        dropped += all.length - batch.length;
        if (dropped) {
          batch.push({ v: 1, ts: iso(time), login: identity.login || undefined, device: identity.device || undefined,
            plugin: "orbit", level: "warn", event: "diagnostics.dropped", data: { count: dropped } });
          counts.dropped += dropped; dropped = 0;
        }
        const byMonth = new Map();
        for (const entry of batch) {
          const month = monthOf(Date.parse(entry.ts) || time);
          byMonth.set(month, `${byMonth.get(month) || ""}${JSON.stringify(entry)}\n`);
        }
        let written = 0;
        for (const [month, text] of byMonth) {
          // A writer may leave lines out (fileWriter) and then answers with the number it wrote.
          try { const count = await writer(month, text); written += Number.isInteger(count) ? count : text.split("\n").length - 1; }
          catch (error) { remember({ v: 1, ts: iso(now()), plugin: "orbit", level: "warn", event: "diagnostics.write-failed", data: scrubDeep(errorFields(error), scrub) }); }
        }
        counts.written += written;
        return written;
      })();
      try { return await flushing; } finally { flushing = null; }
    },
    // The newest records in memory, newest last. filter: { level, plugin, event (prefix), since (ISO) }.
    recent(limit = 100, filter = {}) {
      const since = filter.since ? Date.parse(filter.since) : NaN;
      const rows = ring.filter(entry => (!filter.level || entry.level === filter.level)
        && (!filter.plugin || entry.plugin === filter.plugin)
        && (!filter.event || entry.event.startsWith(filter.event))
        && (!Number.isFinite(since) || Date.parse(entry.ts) >= since));
      return rows.slice(-Math.max(1, Math.min(Number(limit) || 100, settings.ringSize)));
    },
    stats() { return { ...counts, pending: pending.length, summarized: summary.size, plugins: [...plugins], configured: !!writer }; },
  };
  return sink;
}

// A plugin's logger. `build` is the suite build this plugin reports (Identity's `<version>+<BUILD>`, else the manifest version).
function createLogger(app, { plugin, build } = {}) {
  const sink = sinkOf(app), name = String(plugin || "orbit"), asleep = sleepGuard();
  sink.attach(name);
  // A perf record that spans a sleep of the device is not recorded at all.
  const push = (level, event, extra = {}) => level === "perf" && asleep(Number(extra.ms) || 0) ? null : sink.push({ plugin: name, build, level, event, ...extra });
  const logger = {
    sink,
    info(event, data, { keep = false } = {}) { return push("info", event, { data, keep }); },
    warn(event, data) { return push("warn", event, { data }); },
    error(event, error, data) { return push("error", event, { data: data === undefined ? { error: errorFields(error) } : { ...clean(data), error: errorFields(error) } }); },
    perf(event, ms, data) { return push("perf", event, { ms, data }); },
    // Measures from now until end(); returns the elapsed milliseconds.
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
    // Runs `work` and records how long it took; an error is recorded and thrown again.
    async time(event, work, data) {
      const span = logger.span(event, data);
      try { return await work(); }
      catch (error) { logger.error(`${event}.failed`, error, data); throw error; }
      finally { span.end(); }
    },
    async dispose() { await sink.detach(name); },
  };
  return logger;
}

// The path of a device's diagnostics file for a month, relative to the store's log folder: diagnostics/<YYYY-MM>/<login>--<device>.jsonl.
function diagnosticsFile(month, login, device) {
  if (!MONTH.test(String(month))) throw new Error(`Invalid diagnostics month ${month}.`);
  const who = String(login || "unknown").toLowerCase().replace(/[^a-z0-9-]/g, "-").slice(0, 39) || "unknown";
  const id = String(device || "device").replace(/[^A-Za-z0-9-]/g, "").slice(0, 36) || "device";
  return `diagnostics/${month}/${who}--${id}.jsonl`;
}


// The writer that the store's owner gives the sink (`configure({write})`): it appends a flush's lines to this device's
// file of a month and keeps the files bounded. `adapter` is the vault's adapter; `folder()` returns the store's
// diagnostics place now; `check(path)` runs before a path is touched and throws when it must not be (the store is
// moving, the path leaves the vault); `mkdir(path)` creates the parent folders of a new file. The writer
// - thins the lines again (thin), for a sink that an earlier build of another plugin created and that is still in use;
// - writes no perf line once the file has reached PERF_BYTES, and nothing above FILE_BYTES (the write then fails, as
//   before), so errors and warnings keep their room for the rest of the month;
// - once per month and session removes this device's own files of months before the KEEP_MONTHS that precede it.
// It resolves with the number of lines written.
function fileWriter({ adapter, folder, login, device, check = () => {}, mkdir = async () => {} }) {
  let pruned = "";
  const own = month => diagnosticsFile(month, login, device).slice("diagnostics/".length);
  return async (month, text) => {
    const root = folder(), path = `${root}/${own(month)}`;
    await check(path);
    const exists = await adapter.exists(path), size = exists && typeof adapter.stat === "function" ? Number((await adapter.stat(path))?.size) || 0 : 0;
    if (size > FILE_BYTES) throw new Error("This month's diagnostics file is full.");
    const parsed = [];
    for (const line of String(text).split("\n")) { if (!line) continue; try { parsed.push(JSON.parse(line)); } catch { /* A line that is not JSON is not a record. */ } }
    const records = thin(parsed).filter(record => size < PERF_BYTES || record.level !== "perf"), lines = records.map(record => `${JSON.stringify(record)}\n`).join("");
    if (lines && exists) await adapter.append(path, lines);
    else if (lines) { await mkdir(path); await adapter.write(path, lines); }
    if (pruned !== month && typeof adapter.list === "function" && typeof adapter.remove === "function") {
      pruned = month;
      try {
        const index = Number(month.slice(0, 4)) * 12 + Number(month.slice(5)) - 1 - KEEP_MONTHS, oldest = `${String(Math.floor(index / 12)).padStart(4, "0")}-${String(index % 12 + 1).padStart(2, "0")}`;
        for (const sub of (await adapter.list(root)).folders || []) {
          const name = sub.slice(sub.lastIndexOf("/") + 1), old = `${root}/${name}/${own(month).slice(month.length + 1)}`;
          if (!MONTH.test(name) || name >= oldest) continue;
          await check(old);
          if (await adapter.exists(old)) await adapter.remove(old);
        }
      } catch { /* Old files are removed with a later month's first write. */ }
    }
    return records.length;
  };
}

module.exports = { SINK_VERSION, LEVELS, DEFAULTS, sinkOf, createSink, createLogger, diagnosticsFile, errorFields, clean, thin, sleepGuard, fileWriter, FILE_BYTES, PERF_BYTES, KEEP_MONTHS };
