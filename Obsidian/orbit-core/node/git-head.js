"use strict";

const fs = require("node:fs");
const paths = require("node:path");
const { SHA } = require("./git-log-parse");

const HEAD_WATCHERS_KEY = Symbol.for("orbit.gitHistory.headWatchers.v2");
const HEAD_SIGNATURES_KEY = Symbol.for("orbit.gitHistory.headSignatures.v1");
const CONFIG_CACHE_KEY = Symbol.for("orbit.gitHistory.configCache.v1");
const HEAD_POLL_ACTIVE_MS = 2000, HEAD_POLL_IDLE_MS = 16000, HEAD_POLL_IDLE_AFTER_MS = 30000, HEAD_POLL_MIN_MS = 100;
const HEAD_OUTSIDE_GRACE_MS = 1500, HEAD_SIGNATURE_MAX_AGE_MS = 1000;
const TELLS_OF_HEAD = /^(?:HEAD(?:\.lock)?|packed-refs)$/;

const headIo = files => files.promises || { stat: async f => files.statSync(f), readFile: async (f, enc) => files.readFileSync(f, enc) };

async function resolveGitDirs(root, io) {
  const read = f => io.readFile(f, "utf8").catch(() => null);
  const dot = paths.join(root, ".git");
  let dir = null, worktree = false;
  try { if ((await io.stat(dot)).isDirectory()) dir = dot; } catch { return null; }
  if (!dir) {
    const ptr = /^gitdir:\s*(.+?)\s*$/m.exec(await read(dot) || "")?.[1];
    if (!ptr) return null;
    dir = paths.resolve(root, ptr);
    worktree = true;
  }
  const common = await read(paths.join(dir, "commondir"));
  return { dir, commonDir: common?.trim() ? paths.resolve(dir, common.trim()) : dir, worktree };
}

async function readHeadState(root, io = headIo(fs), { gitFallback = null } = {}) {
  const read = f => io.readFile(f, "utf8").catch(() => null);
  const stat = async f => { try { const i = await io.stat(f); return `${i.mtimeMs}:${i.size}`; } catch { return "-"; } };
  const dirs = await resolveGitDirs(root, io);
  if (!dirs) return { signature: "none", sha: "", ref: "", unborn: false, worktree: false, commonDir: "" };
  const { dir, commonDir, worktree } = dirs, headFile = paths.join(dir, "HEAD"), head = await read(headFile);
  const ref = /^ref:\s*(\S+)\s*$/.exec(head || "")?.[1] || "";
  const safe = Boolean(ref) && /^refs\/[^\0\r\n\\]+$/.test(ref) && ref.split("/").every(p => p && p !== "." && p !== "..");
  const parts = [dir, await stat(headFile), head];
  let sha = SHA.test((head || "").trim()) ? head.trim() : "";
  if (safe) {
    for (const folder of new Set([dir, commonDir])) {
      const f = paths.join(folder, ...ref.split("/")), content = await read(f);
      parts.push(await stat(f), content);
      if (!sha && SHA.test((content || "").trim())) sha = content.trim();
    }
  }
  const packed = await stat(paths.join(commonDir, "packed-refs"));
  const reftable = await stat(paths.join(commonDir, "reftable", "tables.list"));
  parts.push(packed, reftable);
  if (!sha && safe && packed !== "-") {
    for (const line of String(await read(paths.join(commonDir, "packed-refs")) || "").split("\n")) {
      const m = /^([0-9a-f]{40}|[0-9a-f]{64}) (\S+)$/.exec(line.trim());
      if (m && m[2] === ref) {
        sha = m[1];
        break;
      }
    }
  }
  if (!sha && reftable !== "-" && gitFallback) {
    try {
      const out = await gitFallback(root);
      if (SHA.test(String(out || "").trim())) sha = String(out).trim();
    } catch {}
  }
  return { signature: JSON.stringify(parts), sha, ref, unborn: Boolean(ref && !sha), worktree, commonDir };
}

async function readGitConfig(repoDir, keys = null) {
  const io = headIo(fs), dirs = await resolveGitDirs(repoDir, io);
  if (!dirs) return {};
  const cfgPath = paths.join(dirs.commonDir, "config"), cache = (globalThis[CONFIG_CACHE_KEY] ||= new Map());
  let stamp = "";
  try { const st = await io.stat(cfgPath); stamp = `${st.mtimeMs}:${st.size}`; } catch { return {}; }
  let parsed = cache.get(cfgPath);
  if (!parsed || parsed.stamp !== stamp) {
    const out = {};
    let sec = "";
    for (const rawLine of String(await io.readFile(cfgPath, "utf8").catch(() => "")).split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#") || line.startsWith(";")) continue;
      const m = /^\[([A-Za-z0-9-]+)(?:\s+"([^"]+)")?\]$/.exec(line);
      if (m) {
        sec = m[2] ? `${m[1].toLowerCase()}.${m[2]}` : m[1].toLowerCase();
        continue;
      }
      const eq = line.indexOf("=");
      if (eq <= 0 || !sec) continue;
      let val = line.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) val = val.slice(1, -1);
      out[`${sec}.${line.slice(0, eq).trim().toLowerCase()}`] = val;
    }
    parsed = { stamp, map: out };
    if (cache.size > 64) cache.clear();
    cache.set(cfgPath, parsed);
  }
  if (!Array.isArray(keys) || !keys.length) return { ...parsed.map };
  const picked = {};
  for (const k of keys) {
    const l = String(k || "").toLowerCase();
    if (Object.hasOwn(parsed.map, l)) picked[k] = parsed.map[l];
  }
  return picked;
}

const sysClock = Object.freeze({ setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: id => clearTimeout(id), now: () => Date.now() });
const sigReg = () => (globalThis[HEAD_SIGNATURES_KEY] ||= new Map());
const saveHead = (root, s, at) => sigReg().set(root, { ...(sigReg().get(root) || {}), value: s.signature, sha: s.sha, at });

async function headSignature(root, { maxAgeMs = HEAD_SIGNATURE_MAX_AGE_MS, fs: files = fs, now = Date.now } = {}) {
  if (typeof root !== "string" || !root) return "";
  const reg = sigReg(), entry = reg.get(root);
  if (entry?.value !== undefined && now() - entry.at <= maxAgeMs) return entry.value;
  if (entry?.pending) return entry.pending;
  const pending = readHeadState(root, headIo(files)).then(s => { saveHead(root, s, now()); return s.signature; })
    .finally(() => { const cur = reg.get(root); if (cur?.pending === pending) delete cur.pending; });
  reg.set(root, { ...entry, pending });
  return pending;
}

function watchHead({ root, fs: files = fs, interval = HEAD_POLL_ACTIVE_MS, onChange, app = null, bus = null, timers = null }, { gitFallback, changeBusOf }) {
  const period = Number.isFinite(interval) && interval >= HEAD_POLL_MIN_MS ? interval : HEAD_POLL_ACTIVE_MS;
  const shared = files === fs && !timers ? (globalThis[HEAD_WATCHERS_KEY] ||= new Map()) : null;
  let watcher = shared?.get(root);
  if (!watcher) {
    const created = headPoller({
      root, files, clock: timers || sysClock, gitFallback: files === fs ? gitFallback : null, changeBusOf,
      onStop: () => { if (shared?.get(root) === created) shared.delete(root); },
    });
    watcher = created;
    shared?.set(root, watcher);
  }
  watcher.attach({ app, bus });
  return watcher.subscribe(onChange, period);
}

function headPoller({ root, files, clock, gitFallback, changeBusOf, onStop }) {
  const io = headIo(files), subs = new Map(), announced = new Set(), detachers = [], outside = new Set(), channels = new Set(), apps = new Set();
  let stopped = false, busy = false, again = false, last = null, lastSha = "", timer = null, fsDeb = null;
  let base = HEAD_POLL_ACTIVE_MS, period = HEAD_POLL_ACTIVE_MS, quiet = clock.now(), pubTo = null;

  const recalc = () => {
    base = Math.min(HEAD_POLL_ACTIVE_MS, ...subs.values());
    if (period > Math.max(HEAD_POLL_IDLE_MS, base) || period < base) period = base;
  };
  const remember = sha => {
    if (!sha) return;
    announced.delete(sha);
    announced.add(sha);
    if (announced.size > 64) announced.delete(announced.values().next().value);
  };
  const connect = () => {
    if (pubTo || stopped) return;
    const found = [...channels, ...[...apps].map(changeBusOf)]
      .find(c => typeof c?.subscribe === "function" && typeof c?.publish === "function");
    if (!found) return;
    pubTo = found;
    detachers.push(found.subscribe("git.head", d => {
      if (d?.after && announced.has(d.after)) return;
      remember(d?.after);
      wake();
    }));
  };
  const hidden = () => { try { return typeof document !== "undefined" && document.hidden === true && last !== null; } catch { return false; } };
  const schedule = () => {
    if (timer !== null) clock.clearTimeout(timer);
    timer = null;
    if (stopped) return;
    period = clock.now() - quiet >= HEAD_POLL_IDLE_AFTER_MS
      ? Math.min(Math.max(period * 2, base), Math.max(HEAD_POLL_IDLE_MS, base))
      : base;
    timer = clock.setTimeout(() => {
      timer = null;
      void tick(false);
    }, period);
    timer?.unref?.();
  };
  const tick = async woken => {
    if (stopped) return;
    connect();
    if (busy) {
      again = true;
      return;
    }
    if (!woken && hidden()) {
      schedule();
      return;
    }
    busy = true;
    try {
      const s = await readHeadState(root, io, { gitFallback });
      if (stopped) return;
      if (files === fs) saveHead(root, s, clock.now());
      const changed = last !== null && s.signature !== last, before = lastSha;
      last = s.signature;
      lastSha = s.sha;
      if (changed) {
        quiet = clock.now();
        period = base;
        const move = Object.freeze({ before, after: s.sha, own: false });
        for (const fn of [...subs.keys()]) {
          try {
            const r = fn?.(move);
            if (typeof r?.catch === "function") r.catch(() => {});
          } catch {}
        }
        if (pubTo && s.sha && s.sha !== before) {
          const id = clock.setTimeout(() => {
            outside.delete(id);
            if (stopped || announced.has(move.after)) return;
            remember(move.after);
            try { pubTo.publish("git.head", { before: move.before, after: move.after, own: false }); } catch {}
          }, HEAD_OUTSIDE_GRACE_MS);
          outside.add(id);
        }
      }
    } catch {
      schedule();
      return;
    } finally {
      busy = false;
    }
    if (again && !stopped) {
      again = false;
      void tick(true);
      return;
    }
    schedule();
  };
  const wake = () => {
    if (stopped) return;
    quiet = clock.now();
    period = base;
    void tick(true);
  };
  const listening = typeof document !== "undefined" && typeof document.addEventListener === "function";
  const visible = () => { if (!document.hidden) wake(); };
  if (listening) document.addEventListener("visibilitychange", visible);
  if (files === fs && typeof fs.watch === "function") {
    void resolveGitDirs(root, io).then(dirs => {
      if (!dirs || stopped) return;
      const trigger = () => {
        if (stopped || fsDeb !== null) return;
        fsDeb = clock.setTimeout(() => {
          fsDeb = null;
          wake();
        }, 250);
        fsDeb?.unref?.();
      };
      const inGitDir = (kind, name) => { if (!name || name === paths.basename(dirs.dir) || TELLS_OF_HEAD.test(name)) trigger(); };
      const places = [[dirs.dir, inGitDir], [paths.join(dirs.commonDir, "refs", "heads"), trigger], [paths.join(dirs.commonDir, "reftable"), trigger]];
      for (const [folder, listener] of places) {
        try {
          const w = fs.watch(folder, { persistent: false }, listener);
          w.on?.("error", () => {});
          detachers.push(() => { try { w.close(); } catch {} });
        } catch {}
      }
    }).catch(() => {});
  }
  void tick(true);
  return {
    attach({ app = null, bus = null } = {}) {
      if (stopped) return;
      if (bus) channels.add(bus);
      if (app && !apps.has(app)) {
        apps.add(app);
        if (typeof app.workspace?.on === "function") {
          const ref = app.workspace.on("orbit-sync:pulled", wake);
          detachers.push(() => app.workspace.offref?.(ref));
        }
      }
      connect();
    },
    subscribe(listener, wanted) {
      subs.set(listener, wanted);
      recalc();
      if (!busy) schedule();
      let done = false;
      return () => {
        if (done) return;
        done = true;
        subs.delete(listener);
        if (subs.size) {
          recalc();
          if (!busy) schedule();
          return;
        }
        stopped = true;
        if (timer !== null) clock.clearTimeout(timer);
        if (fsDeb !== null) clock.clearTimeout(fsDeb);
        timer = fsDeb = null;
        for (const id of outside) clock.clearTimeout(id);
        outside.clear();
        for (const d of detachers.splice(0)) try { d(); } catch {}
        onStop?.();
        if (listening) document.removeEventListener("visibilitychange", visible);
      };
    },
  };
}

module.exports = {
  HEAD_POLL_ACTIVE_MS, HEAD_POLL_IDLE_MS, HEAD_POLL_IDLE_AFTER_MS, HEAD_OUTSIDE_GRACE_MS, HEAD_SIGNATURE_MAX_AGE_MS,
  readHeadState, readGitConfig, headSignature, watchHead,
};
