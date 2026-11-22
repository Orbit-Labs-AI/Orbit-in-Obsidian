"use strict";

const nodePath = require("node:path");
const { randomUUID, randomBytes } = require("node:crypto");
const { classify } = require("./git");
const { verifyObsidianArtifact, loadManifests } = require("./trust");
const { COMMIT_TOKEN_REL } = require("./protection");
const { chunksOf } = require("./engine-access");
const { mergeFile, copyPath, extension } = require("./merge");
const layoutModule = require("../../orbit-collab-core/store-layout");
const { storePath, place, inLayout, currentLayout } = layoutModule;
const { AGENT_FOLDERS, agentFolderOf } = require("../../orbit-collab-core/vault-paths");
const { loginOf } = require("./login");
const { pathKey } = require("./private-sort");
const { ProtectPart } = require("./engine-protect");
const { PrivatePart } = require("./engine-private");
const { LocalPart } = require("./engine-local");
const { AccessPart, SyncWait, EDITOR_TRIES, EDITOR_RETRY_MS, EDITOR_BUDGET_MS } = require("./engine-access");
const markerPath = () => (typeof layoutModule.markerPath === "function" ? layoutModule.markerPath() : layoutModule.MARKER);
const STORE_TOP = /^collaboration(?=\/|$)/i;
const storeCanon = typeof layoutModule.canonicalPath === "function" ? layoutModule.canonicalPath
  : path => (typeof path === "string" && STORE_TOP.test(path) ? `collaboration${path.slice("collaboration".length)}` : path);
const within = typeof layoutModule.within === "function" && typeof layoutModule.canonicalPath === "function" ? (path, folder) => layoutModule.within(path, folder)
  : (path, folder) => typeof path === "string" && typeof folder === "string" && (storeCanon(path) === storeCanon(folder) || storeCanon(path).startsWith(`${storeCanon(folder)}/`));

const PAUSE = "orbit-sync.pause", INDEX = "orbit-sync-index-", STALE_LOCK = 10 * 60000, MIN_GIT = [2, 38];
const REMOTE_TIP = "orbit-sync/remote-tip";
const REWRITTEN = "The remote history was rewritten. Orbit Sync does not merge the old history back; ask a maintainer how to move this device to the new history.";
const MASS_DELETE = 100;
const STORE_RECORD = /^(?:collaboration\/(?:log|state)|Agent\/collaboration\/(?:events|history|packs|purged|flags|admin|documents|accounts|devices|anchors|index|conflicts|diagnostics|boards|explorer-history))\//;
const LOCKS = Symbol.for("orbit-sync.locks");
const BACKOFF = [10000, 30000, 60000, 300000], AUTH_RETRY = 300000, ERROR_RETRY = 60000, PUSH_TRIES = 6;
const DEBOUNCE = 3000, MAX_WAIT = 15000, MAX_BYTES = 50 * 1048576, CAP = 20480;
const IDLE_FETCH_MS = 60000, FULL_CHECK_MS = 120000, PAUSE_POLL_MS = 60000;
const QUIET_STEPS = [[2 * 60000, 1], [10 * 60000, 2], [30 * 60000, 3], [Infinity, 6]], MAX_ACTIVE_FETCH_MS = 60000, MAX_IDLE_FETCH_MS = 300000;
const WAIT_RETRY = 3000, COMPOSE_WAIT_MS = 10000;
const SLOW = { fetch: 5000, push: 5000, merge: 2000, commit: 2000, integrate: 3000, protect: 1000, access: 1000, private: 2000, cycle: 15000 };
const SUMMARY_MS = 30 * 60000;
const FORCED = new Set(["startup", "manual", "resume", "lock removed"]), MANUAL = new Set(["manual", "resume"]);
function scrubText(text, roots = []) {
  let value = String(text || "").replace(/(\b[a-z][a-z0-9+.-]*:\/\/)[^/@\s]+@/gi, "$1***@");
  for (const [root, label] of roots) {
    if (!root || root.length < 2) continue;
    for (const form of new Set([root, root.replace(/\\/g, "/")])) value = value.split(form).join(label);
  }
  return value.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "<email>").slice(0, 2000);
}
const homeDir = () => { try { return require("node:os").homedir(); } catch { return ""; } };
const scrubCredentials = text => String(text || "").replace(/(\b[a-z][a-z0-9+.-]*:\/\/)[^/@\s]+@/gi, "$1***@");
const HOT_MS = 3000;
const SEED = [/^Agent\/collaboration\/(?:(?:[^/]+\/)?README\.md|tasks\.base)$/, /^collaboration\/(?:(?:[^/]+\/){0,2}README\.md|records\/tasks\.base)$/];
const DIAGNOSTICS = /^(?:collaboration\/log|Agent\/collaboration)\/diagnostics\/\d{4}-\d{2}\/[^/]+\.jsonl$/;
const diagnosticsPath = path => DIAGNOSTICS.test(storeCanon(path));
function unionLines(mine, other) {
  const text = buffer => (buffer ? buffer.toString("utf8") : "");
  const ours = text(mine).split("\n").filter(Boolean), seen = new Set(ours), out = [...ours];
  for (const line of text(other).split("\n").filter(Boolean)) if (!seen.has(line)) { seen.add(line); out.push(line); }
  return Buffer.from(out.length ? `${out.join("\n")}\n` : "", "utf8");
}
const CATALOG = /^(?:collaboration|Agent\/collaboration)\/catalog\.json$/;
const DERIVED = (path, base = undefined) => {
  const canon = storeCanon(path);
  return diagnosticsPath(path) || [1, 2].some(layout => (within(path, storePath(layout, "index")) || within(path, storePath(layout, "anchors"))) && canon.endsWith(".json") || storeCanon(storePath(layout, "members")) === canon)
    || CATALOG.test(canon) || (base === null && SEED.some(pattern => pattern.test(canon))) || (currentLayout() === 2 && inLayout(canon, 1));
};
const LAZY = /^(?:collaboration\/(?:state\/(?:accounts|devices|anchors|index|boards)|log\/(?:history|diagnostics|explorer))|Agent\/collaboration\/(?:accounts|devices|anchors|index|history|boards|explorer-history))\//;
const lazyPath = path => LAZY.test(storeCanon(path));
const DEVICE_FILE = /^(?:collaboration\/(?:state\/boards|log\/explorer)|Agent\/collaboration\/(?:boards|explorer-history))\/(?:[^/]+\/)*(?:[^/]*--)?([0-9a-f][0-9a-f-]{5,35})\.jsonl$/i;
const deviceFile = path => (DEVICE_FILE.exec(storeCanon(path))?.[1] || "").toLowerCase();
const LAZY_MS = 60000;
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i;
const EXECUTABLE = /\.(exe|dll|msi|dmg|pkg|so|dylib)$/i, APP_BUNDLE = /(^|\/)[^/]+\.app\/Contents\//i;
function unsharedName(path, trackedDotFolders) {
  const parts = path.split("/");
  if (parts.length > 1 && parts[0].startsWith(".") && !trackedDotFolders.has(parts[0])) return "inside a new hidden folder";
  if (EXECUTABLE.test(path) || APP_BUNDLE.test(path)) return "executable program";
  return "";
}
const STOPS = [["rebase-merge", "A rebase is in progress. Finish or abort it, then sync again."],
  ["rebase-apply", "A rebase is in progress. Finish or abort it, then sync again."],
  ["CHERRY_PICK_HEAD", "A cherry-pick is in progress. Finish or abort it, then sync again."],
  ["REVERT_HEAD", "A revert is in progress. Finish or abort it, then sync again."],
  ["BISECT_LOG", "A bisect is in progress. Run git bisect reset, then sync again."]];
const pad = value => String(value).padStart(2, "0");
function commitTitle(date, count) {
  const offset = -date.getTimezoneOffset(), sign = offset >= 0 ? "+" : "-", size = Math.abs(offset);
  const stamp = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())} ${sign}${pad(Math.floor(size / 60))}:${pad(size % 60)}`;
  return `docs(sync): ${stamp} · ${count} files`;
}
function invalidName(path) {
  for (const part of path.split("/")) {
    if (/[<>:"\\|?*\u0000-\u001f]/.test(part)) return "name has characters Windows does not allow";
    if (/[. ]$/.test(part)) return "name ends with a dot or space";
    if (RESERVED.test(part)) return "name is reserved on Windows";
  }
  return "";
}
function parseStatus(raw) {
  const fields = raw.split("\0"), entries = [];
  for (let index = 0; index < fields.length; index++) {
    const field = fields[index];
    if (field.length < 4) continue;
    const entry = { x: field[0], y: field[1], path: field.slice(3) };
    if ("RC".includes(entry.x) || "RC".includes(entry.y)) entry.from = fields[++index];
    entries.push(entry);
  }
  return entries;
}
const UNMERGED = new Set(["DD", "AU", "UD", "UA", "DU", "AA", "UU"]);
function overwrittenPaths(text) {
  const unquote = value => (!value.startsWith('"') ? value : Buffer.from(value.slice(1, -1).replace(/\\([0-7]{3})|\\(.)/g, (all, octal, char) =>
    octal ? String.fromCharCode(parseInt(octal, 8)) : ({ n: "\n", t: "\t", '"': '"', "\\": "\\" }[char] ?? char)), "latin1").toString("utf8"));
  return String(text || "").split(/\r?\n/).filter(line => line.startsWith("\t")).map(line => unquote(line.slice(1).trimEnd())).filter(Boolean);
}
const FOLDER_REASONS = new Set(["new top-level entry; only the maintainers add these", "inside a new hidden folder", "inside the private folder"]);
function collapseSkipped(items) {
  const out = [], folders = new Map();
  for (const item of items) {
    const slash = item.path.indexOf("/");
    if (slash < 0 || !FOLDER_REASONS.has(item.reason)) { out.push({ path: item.path, reason: item.reason }); continue; }
    const key = `${item.reason}\0${item.path.slice(0, slash)}`;
    if (folders.has(key)) folders.get(key).count += 1;
    else { const entry = { path: item.path.slice(0, slash + 1), reason: item.reason, count: 1 }; folders.set(key, entry); out.push(entry); }
  }
  return out;
}
class SyncStop extends Error {
  constructor(state, message, detail = "") { super(message); this.state = state; this.detail = detail; }
}
function versionAtLeast(text, [major, minor]) {
  const match = /(\d+)\.(\d+)/.exec(String(text || ""));
  return Boolean(match) && (Number(match[1]) > major || (Number(match[1]) === major && Number(match[2]) >= minor));
}
const fileMode = mode => (/^100(644|755)$/.test(mode) ? mode : "100644");
const SPECIAL = new Set(["120000", "160000"]);
const capText = value => (Buffer.byteLength(value || "", "utf8") > CAP ? null : value || "");

class SyncEngine {
  constructor({ git, fs, root, clock = {}, hooks = {}, settings = {} }) {
    this.git = git; this.fs = fs; this.root = root; this.hooks = hooks;
    this.clock = { now: () => Date.now(), setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: id => clearTimeout(id), random: Math.random, ...clock };
    this.settings = { fetchMs: 10000, conflictFolder: () => place("conflicts"), maxBytes: MAX_BYTES, derived: DERIVED, ...settings };
    this.state = { state: "idle", message: "", detail: "", at: 0, ahead: 0, behind: 0, skipped: [], setAside: [], kept: null, heldDeletes: null, heldAccess: [], heldTotal: 0, accessNotes: [], accessError: null, waitingMerge: [], crossed: [], privateSort: null, paused: null, next: 0, branch: "", upstream: "", staleLock: false };
    this.held = new Set(); this.accessHeld = new Map();
    this.privateDue = true; this.privateSeen = ""; this.privateRetryAt = 0; this.privateFailures = 0; this.privateLogged = new Set();
    this.failures = 0; this.running = null; this.again = false; this.stopped = true; this.timer = null; this.touchTimer = null; this.firstTouch = 0;
    this.dirty = true; this.lastFull = 0; this.lazySince = 0; this.lazyTimer = null; this.changedDuring = false;
    this.countsKey = ""; this.countsValue = null; this.upstreamCache = null; this.localLoginCache = null; this.cycleToken = 0; this.lastTips = { head: "", remote: "" };
    this.lastActivity = this.clock.now(); this.privateNames = new Set();
    this.heldDeletions = new Set(); this.deleteGrant = new Set(); this.deleteCheck = null;
    this.selfWritten = new Map(); this.localRolledBack = new Map();
    this.composeSince = 0;
    this.log = this.settings.log || null; this.phase = ""; this.lastFailure = "";
    this.resetStats();
  }
  resetStats() {
    this.stats = { since: this.clock.now(), cycles: 0, git: 0, commits: 0, files: 0, lazyDeferred: 0, statusSkipped: 0, fetches: 0, pulls: 0, merges: 0, pushes: 0, conflicts: 0, kept: 0, errors: 0, editorMerges: 0, phases: {} };
  }
  countGit() { this.stats.git += 1; }
  status() {
    return { ...this.state, skipped: [...this.state.skipped], setAside: [...this.state.setAside], heldAccess: this.state.heldAccess.map(item => ({ ...item, owners: [...item.owners] })),
      accessNotes: (this.state.accessNotes || []).map(item => ({ ...item })), accessError: this.state.accessError ? { ...this.state.accessError } : null,
      waitingMerge: (this.state.waitingMerge || []).map(item => ({ ...item })),
      crossed: this.state.crossed.map(item => ({ ...item })), running: Boolean(this.running) };
  }
  set(patch) {
    if (typeof patch.detail === "string" && patch.detail) patch = { ...patch, detail: scrubCredentials(patch.detail) };
    Object.assign(this.state, patch);
    try { this.hooks.onStatus?.(this.status()); } catch {}
  }
  activity() { this.lastActivity = this.clock.now(); }
  privatePath(path) { return typeof path === "string" && this.privateNames.has(pathKey(path.split("/")[0])); }
  async readPrivateNames() {
    let folder = "";
    try { folder = String((await this.hooks.privateFolder?.()) || ""); } catch { folder = ""; }
    this.privateNames = new Set(folder ? [pathKey(folder)] : []);
    return folder;
  }
  sleep(ms) { return new Promise(resolve => this.clock.setTimeout(resolve, ms)); }

  start() { this.stopped = false; return this.sync("startup"); }
  stop() {
    this.stopped = true; this.clock.clearTimeout(this.timer); this.clock.clearTimeout(this.touchTimer); this.clock.clearTimeout(this.lazyTimer); this.clock.clearTimeout(this.maintainTimer);
    this.timer = this.touchTimer = this.lazyTimer = this.maintainTimer = null;
    this.localLoginCache = null; this.cycleToken = 0;
    this.summary(true);
  }
  schedule(delay, reason = "timer") {
    if (this.stopped) return;
    this.clock.clearTimeout(this.timer);
    this.set({ next: this.clock.now() + delay });
    this.timer = this.clock.setTimeout(() => { this.timer = null; void this.sync(reason); }, delay);
  }
  wake(reason = "focus") {
    if (this.stopped || this.running || ["offline", "auth", "unsupported", "error", "paused"].includes(this.state.state)) return;
    this.activity();
    if (this.state.next && this.state.next - this.clock.now() <= this.settings.fetchMs) return;
    this.schedule(0, reason);
  }
  markSelfWrite(paths, ttlMs = 2000) {
    if (!Array.isArray(paths) || !paths.length) return;
    const until = this.clock.now() + ttlMs;
    for (const path of paths) if (typeof path === "string" && path) this.selfWritten.set(path, until);
  }
  isSelfWrite(path) {
    if (!path || !this.selfWritten.size) return false;
    const now = this.clock.now();
    for (const [key, until] of this.selfWritten) if (until <= now) this.selfWritten.delete(key);
    return (this.selfWritten.get(path) || 0) > now;
  }
  markDirty(path = "") { if (!this.privatePath(path) && !this.isSelfWrite(path)) this.dirty = true; }
  isActive() { try { return this.hooks.active ? this.hooks.active() !== false : true; } catch { return true; } }
  idleDelay(active = this.isActive()) {
    const base = active ? this.settings.fetchMs : Math.max(this.settings.fetchMs, this.settings.idleFetchMs ?? IDLE_FETCH_MS);
    const quiet = this.clock.now() - this.lastActivity, factor = QUIET_STEPS.find(([limit]) => quiet < limit)[1];
    return factor === 1 ? base : Math.max(base, Math.min(base * factor, active ? MAX_ACTIVE_FETCH_MS : MAX_IDLE_FETCH_MS));
  }
  touch(path = "") {
    if (this.privatePath(path) || this.isSelfWrite(path)) return;
    this.dirty = true; this.activity();
    if (this.stopped || ["offline", "auth", "unsupported", "error", "paused"].includes(this.state.state)) return;
    const now = this.clock.now();
    if (!this.touchTimer) this.firstTouch = now;
    this.clock.clearTimeout(this.touchTimer);
    const delay = Math.max(0, Math.min(DEBOUNCE, this.firstTouch + MAX_WAIT - now));
    this.touchTimer = this.clock.setTimeout(() => { this.touchTimer = null; void this.sync("change"); }, delay);
  }
  sync(reason = "manual") {
    if (this.running) {
      if (reason === "change") this.changedDuring = true;
      else { this.again = true; if (reason !== "hot") this.againFull = true; if (FORCED.has(reason)) this.againForced = reason; }
      return this.running;
    }
    if (FORCED.has(reason) || reason === "focus") this.activity();
    this.running = (async () => {
      let delay = this.settings.fetchMs, next = reason, nextReason = "timer";
      try {
        do {
          this.again = false; this.againFull = false; this.againForced = "";
          delay = await this.cycle(next);
          if (this.againFull) next = this.againForced || "change";
        } while (this.again && !this.stopped);
      } finally { this.running = null; }
      if (delay === this.settings.fetchMs && this.state.state === "synced") {
        const active = this.isActive();
        delay = this.idleDelay(active);
        if (active && this.settings.fetchMs > HOT_MS) {
          try { if (this.hooks.hot?.()) { delay = HOT_MS; nextReason = "hot"; } } catch {}
        }
        if (!active) this.planMaintenance();
      }
      this.schedule(delay, nextReason);
      if (this.changedDuring) { this.changedDuring = false; this.touch(); }
      return this.status();
    })();
    return this.running;
  }

  async exclusive(action) {
    const locks = globalThis[LOCKS] || (globalThis[LOCKS] = new Map()), previous = locks.get(this.root) || Promise.resolve();
    let release;
    const mine = new Promise(resolve => { release = resolve; }), tail = previous.then(() => mine);
    locks.set(this.root, tail);
    try { await previous; return await action(); }
    finally { release(); if (locks.get(this.root) === tail) locks.delete(this.root); }
  }
  busy() { return Boolean(globalThis[LOCKS]?.get(this.root)); }
  idle() { return Promise.resolve(globalThis[LOCKS]?.get(this.root)).then(() => {}, () => {}); }

  gitFile(name) { return nodePath.join(this.gitDir, name); }
  workFile(path) { return nodePath.join(this.root, ...path.split("/")); }
  async exists(file) { try { await this.fs.stat(file); return true; } catch { return false; } }
  async pausedUntil() {
    if (!this.gitDir) return null;
    let raw;
    try { raw = await this.fs.readFile(this.gitFile(PAUSE), "utf8"); } catch { return null; }
    let until = 0, by = "", at = 0;
    try { const value = JSON.parse(raw || "{}"); until = Number(value.until) || 0; by = String(value.by || ""); at = Number(value.at) || 0; } catch {}
    if (until && until <= this.clock.now()) { await this.fs.unlink(this.gitFile(PAUSE)).catch(() => {}); return null; }
    if (!at) { try { at = Math.floor((await this.fs.stat(this.gitFile(PAUSE))).mtimeMs); } catch { at = 0; } }
    return { until, by, at };
  }
  async pause(ms = 0, by = "") {
    await this.locate();
    const until = ms > 0 ? this.clock.now() + ms : 0, at = this.clock.now();
    await this.fs.writeFile(this.gitFile(PAUSE), JSON.stringify({ until, by, at }) + "\n");
    if (this.busy()) this.set({ state: "busy", message: "Finishing the current step before pausing" });
    await this.idle();
    this.set({ state: "paused", paused: { until, by, at }, message: "Paused" });
  }
  async resume({ sync = true } = {}) {
    await this.locate();
    await this.fs.unlink(this.gitFile(PAUSE)).catch(() => {});
    this.set({ paused: null, state: "idle", message: "" });
    return sync ? this.sync("resume") : this.status();
  }
  async checkPause() {
    const paused = await this.pausedUntil();
    if (paused) { this.set({ paused }); throw new SyncStop("paused", "Paused"); }
  }
  async locate() {
    if (!this.gitDir) this.gitDir = (await this.git.trimmed(["rev-parse", "--absolute-git-dir"])).replace(/\//g, nodePath.sep);
    return this.gitDir;
  }
  async checkGit() {
    if (this.gitVersion === undefined) this.gitVersion = (await this.git.trimmed(["version"])).replace(/^git version\s*/, "");
    return { version: this.gitVersion, supported: versionAtLeast(this.gitVersion, MIN_GIT) };
  }
  async lockFiles(repo = this.repo) {
    const common = await this.commonDir(), ref = name => `${nodePath.join(common, ...name.split("/"))}.lock`;
    return [this.gitFile("index.lock"), this.gitFile("HEAD.lock"), nodePath.join(common, "packed-refs.lock"),
      ...(repo ? [ref(`refs/heads/${repo.branch}`), ref(repo.tracking)] : [])];
  }
  async gitRunning() {
    try { return typeof this.git.running === "function" ? await this.git.running(this.root) : null; } catch { return null; }
  }
  async heldLocks(repo = this.repo) {
    const found = [];
    for (const file of await this.lockFiles(repo)) {
      try { const stat = await this.fs.stat(file); found.push({ file, age: this.clock.now() - stat.mtimeMs }); } catch {}
    }
    if (found.some(item => item.age >= STALE_LOCK)) {
      const busy = await this.gitRunning();
      for (const item of found) item.stale = item.age >= STALE_LOCK && busy !== true;
    }
    return found;
  }
  async waitForLocks(repo = null) {
    for (let wait = 0; ; wait++) {
      const locks = await this.heldLocks(repo);
      if (!locks.length) return true;
      const stale = locks.find(item => item.stale);
      if (stale) { this.set({ state: "blocked", message: "A stale Git lock stops sync", detail: locks.filter(item => item.stale).map(item => item.file).join("\n"), staleLock: true }); return false; }
      if (wait >= 5) { this.set({ state: "waiting", message: "Waiting for another Git process", detail: "" }); return false; }
      await this.sleep(1000);
    }
  }
  async removeStaleLock() {
    return this.exclusive(async () => {
      await this.locate();
      const locks = await this.heldLocks();
      if (!locks.length) { this.set({ staleLock: false }); return false; }
      if (locks.some(item => item.age < STALE_LOCK)) throw new Error("The Git lock is recent; another Git process may still be running.");
      if (locks.some(item => !item.stale)) throw new Error("A Git process is still running in this vault; the lock was not removed.");
      for (const item of locks) await this.fs.unlink(item.file).catch(() => {});
      try { this.log?.info?.("sync.lock-removed", { count: locks.length, names: locks.map(item => nodePath.basename(item.file)) }, { keep: true }); } catch {}
      this.set({ staleLock: false });
      return true;
    }).finally(() => { void this.sync("lock removed"); });
  }

  cycle(reason) { return this.exclusive(() => this.cycleLocked(reason)); }
  async step(name, work, data = null) {
    const before = this.phase, started = this.clock.now();
    this.phase = name;
    try { return await work(); }
    catch (error) { if (error && typeof error === "object" && !error.phase) { try { error.phase = name; } catch {} } throw error; }
    finally {
      const ms = this.clock.now() - started, entry = this.stats.phases[name] || (this.stats.phases[name] = { n: 0, total: 0, max: 0 });
      entry.n += 1; entry.total += ms; entry.max = Math.max(entry.max, ms);
      if (ms >= (SLOW[name] ?? Infinity)) { try { this.log?.perf?.(`sync.${name}`, ms, data ? data() : undefined); } catch {} }
      this.phase = before;
    }
  }
  async cycleLocked(reason) {
    const started = this.clock.now(), gitBefore = this.stats.git;
    this.stats.cycles += 1;
    this.cycleToken += 1;
    try {
      const repo = await this.preflight();
      if (!repo) return this.state.state === "paused" ? this.pauseDelay() : this.state.state === "waiting" ? 2000 : ERROR_RETRY;
      this.set({ state: "syncing", reason });
      const full = reason !== "hot" && (this.dirty || FORCED.has(reason) || this.clock.now() - this.lastFull >= FULL_CHECK_MS);
      if (full) {
        await this.hooks.saveEditors?.();
        await this.onBranch(repo);
        await this.step("commit", () => this.commitLocal(repo, { flush: MANUAL.has(reason) }));
      } else if (reason !== "hot") this.stats.statusSkipped += 1;
      let pushes = 0, dirty = 0, pushed = false;
      let counts = await this.counts(repo);
      let fetchNow = !counts.ahead || !this.lastTips.remote;
      for (;;) {
        await this.checkPause();
        if (fetchNow) { fetchNow = false; await this.step("fetch", () => this.fetch(repo)); counts = await this.counts(repo); }
        await this.guardRemote(repo, this.lastTips.remote);
        let { ahead, behind } = counts;
        if (behind) {
          try { await this.step("integrate", () => this.integrate(repo, ahead)); }
          catch (error) {
            if (error?.commitFirst && dirty++ < 3) {
              await this.hooks.saveEditors?.(); await this.onBranch(repo); await this.step("commit", () => this.commitLocal(repo, { flush: true }));
              counts = await this.counts(repo); continue;
            }
            if (classify(error.stderr || error.message) === "dirty" && dirty++ < 3) {
              await this.setAside(error.stderr || error.message);
              await this.hooks.saveEditors?.(); await this.onBranch(repo); await this.step("commit", () => this.commitLocal(repo, { flush: true }));
              counts = await this.counts(repo); continue;
            }
            throw error;
          }
          counts = await this.counts(repo);
          ({ ahead, behind } = counts);
        }
        this.set({ ahead, behind });
        if (!ahead) break;
        await this.checkPause();
        await this.onBranch(repo);
        await this.checkOutgoing(repo);
        try {
          await this.step("push", () => this.git.run(["push", "--porcelain", repo.remote, `refs/heads/${repo.branch}:refs/heads/${repo.remoteBranch}`], { timeout: 120000 }));
          this.stats.pushes += 1; pushed = true; this.activity(); break;
        }
        catch (error) {
          if (classify(`${error.stderr || error.message}\n${error.stdout || ""}`) === "rejected" && ++pushes < PUSH_TRIES) { fetchNow = true; await this.sleep(300 + Math.floor(this.clock.random() * 1200)); continue; }
          throw error;
        }
      }
      if (pushed) { counts = await this.counts(repo); await this.guardRemote(repo, this.lastTips.remote); }
      if (reason !== "hot") await this.sortPrivateStep(reason, repo);
      if (this.auditDue && this.clock.now() >= (this.auditAfter || 0)) { try { await this.checkCrossed(""); } catch (error) { try { this.log?.warn?.("sync.access-audit-failed", { error: String(error?.name || "Error") }); } catch {} } }
      this.failures = 0; this.lastFailure = "";
      this.set({ state: "synced", message: "", detail: "", at: this.clock.now(), ...counts });
      return this.settings.fetchMs;
    } catch (error) {
      return this.fail(error);
    } finally {
      const ms = this.clock.now() - started;
      if (ms >= SLOW.cycle) { try { this.log?.perf?.("sync.cycle", ms, { reason, git: this.stats.git - gitBefore, state: this.state.state }); } catch {} }
      this.summary(false);
    }
  }
  pauseDelay() {
    const until = Number(this.state.paused?.until) || 0;
    return until ? Math.max(1000, Math.min(PAUSE_POLL_MS, until - this.clock.now())) : PAUSE_POLL_MS;
  }
  summary(final) {
    if (!this.log || (!final && this.clock.now() - this.stats.since < SUMMARY_MS) || !this.stats.cycles) return;
    const minutes = Math.max(1, (this.clock.now() - this.stats.since) / 60000), stats = this.stats, phases = {};
    for (const [name, entry] of Object.entries(stats.phases)) phases[name] = { n: entry.n, avg: Math.round(entry.total / Math.max(1, entry.n)), max: Math.round(entry.max) };
    try {
      this.log.info?.("sync.summary", { minutes: Math.round(minutes), cycles: stats.cycles, git: stats.git, gitPerMinute: Math.round(stats.git / minutes * 10) / 10,
        commits: stats.commits, files: stats.files, lazyDeferred: stats.lazyDeferred, statusSkipped: stats.statusSkipped, fetches: stats.fetches, pulls: stats.pulls,
        merges: stats.merges, pushes: stats.pushes, conflicts: stats.conflicts, kept: stats.kept, errors: stats.errors, phases }, { keep: true });
    } catch {}
    this.resetStats();
  }
  async fail(error) {
    if (error?.wait) { this.set({ state: "waiting", message: error.message, detail: error.detail || "" }); return WAIT_RETRY; }
    if (error instanceof SyncStop) {
      this.set({ state: error.state, message: error.message, detail: error.detail });
      if (error.state !== "paused") this.record("sync.stopped", { state: error.state, message: error.message, phase: this.phase });
      return error.state === "paused" ? this.pauseDelay() : ERROR_RETRY;
    }
    let kind = error?.code === "ENOENT" ? "unavailable" : classify(error?.stderr || error?.message);
    if (error?.code === "TIMEOUT") kind = ["fetch", "push"].includes(error.args?.[0]) ? "offline" : "timeout";
    const detail = String(error?.message || error).slice(0, 2000);
    this.stats.errors += 1;
    this.record("sync.error", { kind: kind || "error", phase: error?.phase || this.phase || "cycle", exit: error?.code ?? null, args: Array.isArray(error?.args) ? error.args.slice(0, 3).join(" ") : "" }, error);
    let ahead = this.state.ahead;
    try { if (this.repo) ahead = (await this.counts(this.repo)).ahead; } catch {}
    if (kind === "offline") {
      const delay = BACKOFF[Math.min(this.failures++, BACKOFF.length - 1)];
      this.set({ state: "offline", message: "Offline", detail, ahead });
      return delay;
    }
    if (kind === "auth") { this.set({ state: "auth", message: "Sign in to GitHub again", detail, ahead }); return AUTH_RETRY; }
    if (kind === "unavailable") { this.set({ state: "unavailable", message: "Git unavailable", detail }); return AUTH_RETRY; }
    if (kind === "locked" || kind === "reflock") { this.set({ state: "waiting", message: "Waiting for another Git process", detail }); return 2000; }
    if (kind === "hostkey") { this.set({ state: "auth", message: "The Git server's SSH host key could not be verified", detail, ahead }); return AUTH_RETRY; }
    if (kind === "timeout") { this.set({ state: "error", message: "A Git command took too long and was stopped", detail, ahead }); return ERROR_RETRY; }
    this.set({ state: "error", message: "Sync failed", detail, ahead });
    return ERROR_RETRY;
  }
  record(event, data, error = null) {
    if (!this.log) return;
    const key = `${event}:${data?.kind || data?.state || ""}:${data?.phase || ""}:${String(error?.message || data?.message || "").slice(0, 120)}`;
    if (key === this.lastFailure) return;
    this.lastFailure = key;
    try {
      const roots = [[this.root, "<vault>"], [this.gitDir, "<git>"], [homeDir(), "~"]], scrub = value => scrubText(value, roots);
      const fields = error ? { name: String(error?.name || "Error"), message: scrub(error?.message || error), code: error?.code ?? undefined } : null;
      const details = error ? { ...data, args: scrub(data?.args || ""), stderr: scrub(error?.stderr || "").slice(0, 300) } : null;
      if (error && data?.kind === "offline") this.log.info?.(event, { ...details, error: fields }, { keep: true });
      else if (error) this.log.error?.(event, fields, details);
      else this.log.warn?.(event, { ...data, message: data?.message === undefined ? undefined : scrub(data.message) });
    } catch {}
  }

  async preflight() {
    try { await this.locate(); }
    catch (error) {
      if (error?.code === "ENOENT") throw error;
      this.set({ state: "blocked", message: "This vault is not a Git repository", detail: String(error.message || "") }); return null;
    }
    const git = await this.checkGit();
    if (!git.supported) { this.set({ state: "unsupported", message: "Update Git to 2.38 or newer to use Orbit Sync", detail: `git ${git.version}` }); return null; }
    const paused = await this.pausedUntil();
    if (paused) { this.set({ state: "paused", paused, message: "Paused" }); return null; }
    if (this.state.paused) this.set({ paused: null });
    for (const [name, message] of STOPS) if (await this.exists(this.gitFile(name))) { this.set({ state: "blocked", message, detail: "" }); return null; }
    await this.cleanIndexes();
    if (await this.exists(this.gitFile("MERGE_HEAD"))) { this.set({ state: "blocked", message: "A merge is in progress outside Orbit Sync. Finish or abort it, then sync again.", detail: "" }); return null; }
    const branch = await this.currentBranch();
    if (!branch) { this.set({ state: "blocked", message: "No branch is checked out", detail: "" }); return null; }
    if (this.settings.branch && branch !== this.settings.branch) {
      this.set({ state: "blocked", message: "Another branch is checked out. Orbit Sync syncs only its own branch on this device; switch back to sync.", detail: `${this.settings.branch} → ${branch}`, branch });
      return null;
    }
    const { remote, merge } = await this.upstreamOf(branch);
    if (!remote || remote === "." || !merge.startsWith("refs/heads/")) { this.set({ state: "blocked", message: "The branch has no upstream branch", detail: branch }); return null; }
    const remoteBranch = merge.slice("refs/heads/".length), tracking = `refs/remotes/${remote}/${remoteBranch}`;
    if (this.settings.upstream && `${remote}/${remoteBranch}` !== this.settings.upstream) {
      this.set({ state: "blocked", message: "The branch's upstream changed. Orbit Sync syncs only with the upstream it started with on this device; set it back, or clear the synced branch in the settings to accept the new one.", detail: `${this.settings.upstream} → ${remote}/${remoteBranch}`, branch });
      return null;
    }
    const repo = { branch, remote, remoteBranch, tracking };
    if (!(await this.waitForLocks(repo))) return null;
    if (this.state.staleLock) this.set({ staleLock: false });
    this.repo = repo;
    this.set({ branch, upstream: `${remote}/${remoteBranch}` });
    return repo;
  }
  async currentBranch() {
    let text = null;
    try { text = await this.fs.readFile(this.gitFile("HEAD"), "utf8"); } catch { text = null; }
    if (typeof text === "string") {
      const match = /^ref: refs\/heads\/(.+?)\s*$/.exec(text);
      if (match) return match[1];
      if (/^[0-9a-f]{40,64}\s*$/.test(text)) return "";
    }
    return (await this.git.run(["symbolic-ref", "--short", "-q", "HEAD"], { ok: [0, 1] })).stdout.toString("utf8").trim();
  }
  async upstreamOf(branch) {
    let stamp = "";
    try { const stat = await this.fs.stat(await this.configFile()); stamp = `${stat.mtimeMs}:${stat.size}`; } catch { stamp = ""; }
    const cached = this.upstreamCache;
    if (stamp && cached && cached.branch === branch && cached.stamp === stamp) return cached;
    const esc = branch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const lines = (await this.git.text(["config", "--get-regexp", `^branch\\.${esc}\\.(remote|merge)$`], { ok: [0, 1] })).split(/\r?\n/).filter(Boolean);
    let remote = "", merge = "";
    for (const line of lines) {
      const space = line.indexOf(" ");
      if (space < 0) continue;
      const key = line.slice(0, space), val = line.slice(space + 1).trim();
      if (key === `branch.${branch}.remote`) remote = val;
      else if (key === `branch.${branch}.merge`) merge = val;
    }
    const result = { branch, stamp, remote, merge };
    this.upstreamCache = stamp ? result : null;
    return result;
  }
  async configFile() {
    if (this.configPath) return this.configPath;
    let dir = this.gitDir;
    try { const common = (await this.fs.readFile(this.gitFile("commondir"), "utf8")).trim(); if (common) dir = nodePath.resolve(this.gitDir, common); } catch {}
    this.configPath = nodePath.join(dir, "config");
    return this.configPath;
  }
  async commonDir() { return nodePath.dirname(await this.configFile()); }
  async refTip(name) {
    const common = await this.commonDir();
    try {
      const text = (await this.fs.readFile(nodePath.join(common, ...name.split("/")), "utf8")).trim();
      return /^[0-9a-f]{40,64}$/.test(text) ? text : null;
    } catch (error) { if (!["ENOENT", "ENOTDIR", "EISDIR"].includes(error?.code)) return null; }
    const file = nodePath.join(common, "packed-refs");
    let stat;
    try { stat = await this.fs.stat(file); } catch (error) { return error?.code === "ENOENT" ? "" : null; }
    const stamp = `${stat.mtimeMs}:${stat.size}`;
    if (this.packedRefs?.stamp !== stamp) {
      const refs = new Map();
      try { for (const line of (await this.fs.readFile(file, "utf8")).split("\n")) { const match = /^([0-9a-f]{40,64}) (\S.*)$/.exec(line); if (match) refs.set(match[2], match[1]); } }
      catch { return null; }
      this.packedRefs = { stamp, refs };
    }
    return this.packedRefs.refs.get(name) || "";
  }
  async tips(repo) {
    const local = `refs/heads/${repo.branch}`;
    let head = await this.refTip(local), remote = head ? await this.refTip(repo.tracking) : null;
    if (!head || remote === null) {
      const rows = (await this.git.text(["for-each-ref", "--format=%(objectname) %(refname)", local, repo.tracking])).split("\n").filter(Boolean);
      const tip = name => rows.map(row => row.split(" ")).find(([, ref]) => ref === name)?.[0] || "";
      head = tip(local); remote = tip(repo.tracking);
    }
    return this.lastTips = { head, remote };
  }
  async guardRemote(repo, tip) {
    if (!tip) return;
    const file = this.gitFile(REMOTE_TIP.split("/").join(nodePath.sep));
    if (this.remoteSeen === undefined) {
      this.remoteSeen = "";
      try { const [ref, sha] = (await this.fs.readFile(file, "utf8")).trim().split(" "); if (ref === repo.tracking && /^[0-9a-f]{40,64}$/.test(sha || "")) this.remoteSeen = sha; } catch {}
    }
    const seen = this.remoteSeen;
    if (seen === tip) return;
    const ancestor = async (a, b) => (await this.git.run(["merge-base", "--is-ancestor", a, b], { ok: [0, 1, 128] })).code === 0;
    if (seen && tip !== this.lastTips.head && !(await ancestor(seen, tip)) && await ancestor(seen, "HEAD")) throw new SyncStop("blocked", REWRITTEN, `${repo.remote}/${repo.remoteBranch}`);
    this.remoteSeen = tip;
    try { await this.fs.mkdir(nodePath.dirname(file), { recursive: true }); await this.fs.writeFile(file, `${repo.tracking} ${tip}\n`); } catch {}
  }
  async onBranch(repo) {
    const branch = await this.currentBranch();
    if (branch !== repo.branch) throw new SyncStop("blocked", "The checked-out branch changed during sync", `${repo.branch} → ${branch || "HEAD"}`);
  }
  async cleanIndexes() {
    if (this.cleaned) return;
    this.cleaned = true;
    let names = [];
    try { names = (await this.fs.readdir(this.gitDir)).filter(name => name.startsWith(INDEX)); } catch { return; }
    for (const name of names) {
      try { const stat = await this.fs.stat(this.gitFile(name)); if (this.clock.now() - stat.mtimeMs > STALE_LOCK) await this.fs.unlink(this.gitFile(name)); } catch {}
    }
  }
  async checkOutgoing(repo) {
    if ((await this.git.run(["rev-parse", "--verify", "-q", repo.tracking], { ok: [0, 1] })).code !== 0) return;
    const added = await this.git.fields(["diff", "--name-only", "--no-renames", "--diff-filter=A", "-z", repo.tracking, "HEAD"]);
    const bad = added.filter(path => invalidName(path));
    if (bad.length) throw new SyncStop("blocked", "A commit to push has a file name that Windows cannot use. Rename the file, then sync again.", bad.slice(0, 20).join("\n"));
  }
  async gitIdentityStamp() {
    if (typeof this.fs?.stat !== "function") return "";
    const candidates = [];
    if (this.gitDir) candidates.push(await this.configFile());
    else if (this.git?.cwd) candidates.push(nodePath.join(this.git.cwd, ".git", "config"));
    const env = this.git?.configEnv || this.git?.env || process.env;
    const home = env.HOME || homeDir();
    const globalCfg = env.GIT_CONFIG_GLOBAL || (env.GIT_CONFIG_NOGLOBAL === "1" || !home ? "" : nodePath.join(home, ".gitconfig"));
    const xdgBase = env.XDG_CONFIG_HOME || (home ? nodePath.join(home, ".config") : "");
    const xdgCfg = env.GIT_CONFIG_NOGLOBAL === "1" || !xdgBase ? "" : nodePath.join(xdgBase, "git", "config");
    for (const file of [globalCfg, xdgCfg]) if (file) candidates.push(file);
    let hits = 0;
    const parts = [];
    for (const file of candidates) {
      try { const stat = await this.fs.stat(file); hits += 1; parts.push(`${stat.ino || 0}:${stat.mtimeMs}:${stat.ctimeMs || 0}:${stat.size}`); }
      catch { parts.push("-"); }
    }
    return hits > 0 && (this.gitDir || parts[0] !== "-") ? parts.join("|") : "";
  }
  async localLogin() {
    const stamp = await this.gitIdentityStamp(), cached = this.localLoginCache;
    let email = "", name = "";
    if (cached && (stamp ? cached.stamp === stamp : this.cycleToken > 0 && cached.cycle === this.cycleToken)) {
      email = cached.email; name = cached.name;
    } else {
      const lines = (await this.git.text(["config", "--get-regexp", "^user\\.(email|name)$"], { ok: [0, 1] })).split(/\r?\n/).filter(Boolean);
      for (const line of lines) {
        const space = line.indexOf(" ");
        if (space < 0) continue;
        const key = line.slice(0, space), val = line.slice(space + 1).trim();
        if (key === "user.email") email = val;
        else if (key === "user.name") name = val;
      }
      if (stamp || this.cycleToken > 0) this.localLoginCache = { cycle: this.cycleToken, stamp, email, name };
    }
    return loginOf(email, name, (await this.hooks.members?.()) || []);
  }
  async setAside(message) {
    const access = new Map(), typing = new Set();
    for (const entry of this.accessHeld?.values() || []) {
      for (const path of [entry.path, entry.from].filter(Boolean)) { if (entry.reason === "typing") typing.add(path); else access.set(path.toLowerCase(), path); }
    }
    const named = overwrittenPaths(message);
    const blocked = [...new Set(named.map(path => access.get(path.toLowerCase())).filter(Boolean))];
    if (blocked.length) await this.keepHeldForPull(blocked);
    const paths = named.filter(path => this.held.has(path) && !access.has(path.toLowerCase()) && !typing.has(path));
    if (!paths.length) return [];
    const inHead = new Set(await this.git.fields(["ls-tree", "-r", "-z", "--name-only", "HEAD", "--", ...paths], { ok: [0, 128] }));
    const login = await this.localLogin(), now = new Date(this.clock.now()), moved = [];
    for (const path of paths) {
      let kept = false;
      if (inHead.has(path) && this.hooks.keepsLocal) { try { kept = (await this.hooks.keepsLocal(path)) === true; } catch { kept = false; } }
      if (kept) { await this.git.run(["checkout", "HEAD", "--", path]); this.held.delete(path); continue; }
      const copy = copyPath(path, login, now), file = this.workFile(path);
      let safe = false;
      for (let attempt = 0; attempt < 3 && !safe; attempt++) {
        try { const before = await this.fs.stat(file); await this.fs.copyFile(file, this.workFile(copy)); const after = await this.fs.stat(file); safe = before.mtimeMs === after.mtimeMs && before.size === after.size; }
        catch { break; }
      }
      if (!safe) continue;
      if (inHead.has(path)) await this.git.run(["checkout", "HEAD", "--", path]);
      else await this.fs.unlink(this.workFile(path));
      this.held.delete(path);
      moved.push({ path, copy });
    }
    if (moved.length) {
      this.set({ setAside: [...this.state.setAside, ...moved].slice(-50) });
      const restored = moved.map(item => item.path).filter(path => inHead.has(path));
      if (restored.length) await this.hooks.afterRevert?.(restored);
    }
    return moved;
  }
  async counts(repo) {
    const { head, remote } = await this.tips(repo), key = `${head}..${remote}`;
    if (head && key === this.countsKey && this.countsValue) return { ...this.countsValue };
    let value;
    if (!remote) value = { ahead: head ? Number(await this.git.trimmed(["rev-list", "--count", "HEAD"])) : 0, behind: 0 };
    else if (head === remote) value = { ahead: 0, behind: 0 };
    else { const [ahead, behind] = (await this.git.trimmed(["rev-list", "--left-right", "--count", `HEAD...${repo.tracking}`])).split(/\s+/).map(Number); value = { ahead, behind }; }
    this.countsKey = head ? key : ""; this.countsValue = value;
    return { ...value };
  }
  async fetch(repo) {
    this.stats.fetches += 1;
    try { await this.git.run(["fetch", "--no-tags", "--no-auto-maintenance", "--no-write-fetch-head", repo.remote, `refs/heads/${repo.remoteBranch}:${repo.tracking}`], { timeout: 120000 }); }
    catch (error) {
      if (/^ ?! \[rejected\].*\(non-fast-forward\)/m.test(error?.stderr || "")) throw new SyncStop("blocked", REWRITTEN, `${repo.remote}/${repo.remoteBranch}`);
      throw error;
    }
  }

  async commitLocal(repo = null, { flush = false } = {}) {
    this.dirty = false; this.lastFull = this.clock.now();
    await this.readPrivateNames();
    await this.settlePending();
    if (!this.auditState) await this.loadAudit();
    const raw = await this.git.text(["status", "--porcelain=v1", "-z", "--untracked-files=all"]);
    const entries = parseStatus(raw);
    if (!entries.length) {
      if (this.state.skipped.length || this.state.heldDeletes) this.set({ skipped: [], heldDeletes: null });
      this.held = new Set(); this.heldDeletions = new Set(); this.deleteGrant = new Set(); this.deleteCheck = null; this.lazySince = 0;
      await this.settleAccess(new Map());
      await this.releaseHeldConflicts(new Set(), new Set());
      return 0;
    }
    const unmerged = entries.filter(entry => UNMERGED.has(entry.x + entry.y));
    if (unmerged.length) throw new SyncStop("blocked", "Git's index has unmerged files (for example after git stash pop). Resolve them with Git, then sync again.", unmerged.slice(0, 20).map(entry => entry.path).join("\n"));
    const { tracked, lower: lowerHead, dotFolders } = await this.trackedFiles(repo);
    const lowerNew = new Map(), lower = { get: key => lowerNew.get(key) ?? lowerHead.get(key), set: (key, value) => lowerNew.set(key, value) };
    let folders = null;
    const folderMap = () => {
      if (folders) return folders;
      folders = new Map();
      for (const path of tracked) { const parts = path.split("/"); for (let index = 1; index < parts.length; index++) { const prefix = parts.slice(0, index).join("/"), key = prefix.toLowerCase(); if (!folders.has(key)) folders.set(key, prefix); } }
      return folders;
    };
    const leaving = new Set();
    for (const entry of entries) { if (entry.from) leaving.add(entry.from); if (entry.x === "D") leaving.add(entry.path); }
    const caseVariant = new Set(), lowerKept = new Set(entries.filter(entry => entry.x !== "D").map(entry => entry.path.toLowerCase()));
    for (const path of leaving) if (lowerKept.has(path.toLowerCase()) && !entries.some(entry => entry.path === path && entry.x !== "D")) caseVariant.add(path);
    for (const entry of entries) {
      if (!"ARC".includes(entry.x) || tracked.has(entry.path) || !entry.path.includes("/")) continue;
      const spelled = this.spellFolders(entry.path, folderMap());
      if (spelled === entry.path) continue;
      const a = entry.path.split("/"), b = spelled.split("/");
      let index = 0; while (index < a.length - 1 && a[index] === b[index]) index++;
      const old = `${b.slice(0, index + 1).join("/")}/`, under = [...tracked].filter(file => file.startsWith(old));
      if (under.length && under.every(file => leaving.has(file))) folders.set(a.slice(0, index + 1).join("/").toLowerCase(), a.slice(0, index + 1).join("/"));
    }
    const candidates = new Map(), skipped = [];
    for (const entry of entries) {
      const items = [{ path: entry.path, x: entry.x, y: entry.y }, ...(entry.from ? [{ path: entry.from, x: "D", y: " ", source: true }] : [])];
      for (const item of items) {
        if (item.source && skipped.some(other => other.path === entry.path)) { skipped.push({ path: item.path, reason: "renamed to a name that is not synced" }); continue; }
        let path = item.path;
        if (path.endsWith("/") || candidates.has(path)) continue;
        const added = !tracked.has(path) && item.x !== "D", deleted = item.y === "D" || (item.x === "D" && item.y === " ");
        let reason = this.privatePath(path) ? "inside the private folder" : added ? invalidName(path) || unsharedName(path, dotFolders) : "";
        if (!reason && added && path.includes("/")) {
          const spelled = this.spellFolders(path, folderMap());
          if (spelled !== path) {
            let same = false;
            try { const [a, b] = [await this.fs.stat(this.workFile(path)), await this.fs.stat(this.workFile(spelled))]; same = a.ino === b.ino && a.dev === b.dev; } catch { same = false; }
            if (same && !candidates.has(spelled)) {
              let unstaged = true;
              if (item.x !== "?") { try { await this.git.run(["rm", "--cached", "-q", "--ignore-unmatch", "--", path]); } catch { unstaged = false; } }
              if (unstaged) { path = spelled; caseVariant.delete(spelled); } else reason = "could not be staged under the folder's spelling; tried again at the next sync";
            } else reason = "folder name differs from an existing folder only in letter case";
          }
          if (!reason) { const parts = path.split("/"); for (let index = 1; index < parts.length; index++) { const prefix = parts.slice(0, index).join("/"); if (!folders.has(prefix.toLowerCase())) folders.set(prefix.toLowerCase(), prefix); } }
        }
        if (!reason && added) {
          const other = lower.get(path.toLowerCase());
          if (other && other !== path && !leaving.has(other)) reason = "name differs from another file only in letter case";
          else lower.set(path.toLowerCase(), path);
        }
        if (!reason && !deleted) {
          try { const stat = await this.fs.lstat(this.workFile(path)); reason = stat.isSymbolicLink() ? "symbolic link" : stat.size > this.settings.maxBytes ? "larger than 50 MB" : ""; } catch {}
        }
        if (reason) skipped.push({ path, reason });
        else candidates.set(path, { path, x: item.x, y: item.y, status: item.x + item.y, untracked: item.x === "?" });
      }
    }
    if (this.localRolledBack.size && candidates.size) {
      const checkPaths = [...this.localRolledBack.keys()].filter(path => candidates.has(path));
      if (checkPaths.length) {
        const currentBlobs = await this.headBlobs(checkPaths);
        for (const path of checkPaths) {
          const expectedSha = this.localRolledBack.get(path), nowSha = currentBlobs.get(path) || "";
          if (expectedSha === nowSha) { candidates.delete(path); skipped.push({ path, reason: "untrusted configuration rolled back locally" }); }
          else this.localRolledBack.delete(path);
        }
      }
    }
    let guard = null;
    try { guard = this.hooks.protection ? await this.hooks.protection() : null; } catch { guard = null; }
    if (guard?.rules && candidates.size) {
      const held = await this.step("protect", () => this.protect(candidates, tracked, guard));
      skipped.push(...held);
    }
    this.set({ skipped: collapseSkipped(skipped) });
    const list = [...candidates.values()];
    const filtered = this.hooks.filterCommit ? await this.hooks.filterCommit(list) : { stage: list.map(item => item.path), revert: [] };
    const named = items => (items || []).map(item => (typeof item === "string" ? item : item?.path)).filter(path => candidates.has(path));
    const reverting = named(filtered?.revert), revert = reverting.filter(path => tracked.has(path)), unstage = reverting.filter(path => !tracked.has(path));
    if (revert.length) { this.markSelfWrite(revert, 2000); await this.git.chunked(["checkout", "HEAD"], revert); await this.hooks.afterRevert?.(revert); }
    if (unstage.length) await this.git.chunked(["rm", "--cached", "-q", "--ignore-unmatch"], unstage);
    let stage = named(filtered?.stage).filter(path => !reverting.includes(path));
    stage = await this.holdDeletions(stage, candidates, tracked, raw);
    stage = await this.accessStep(stage, candidates, tracked, entries);
    let deferred = new Set();
    if (stage.length && stage.every(lazyPath) && !revert.length && !flush) {
      const now = this.clock.now();
      if (!this.lazySince) this.lazySince = now;
      if (now - this.lazySince < LAZY_MS) {
        deferred = new Set(stage); stage = [];
        this.stats.lazyDeferred += 1;
        this.clock.clearTimeout(this.lazyTimer);
        this.lazyTimer = this.clock.setTimeout(() => { this.lazyTimer = null; this.touch(); }, this.lazySince + LAZY_MS - now + 50);
      }
    }
    if (stage.length) { this.lazySince = 0; this.clock.clearTimeout(this.lazyTimer); this.lazyTimer = null; }
    const staging = new Set(stage);
    this.held = new Set([...skipped.map(item => item.path), ...list.map(item => item.path).filter(path => !staging.has(path) && !reverting.includes(path) && !deferred.has(path))]);
    const stagedByHand = new Set(entries.filter(entry => entry.x !== " " && entry.x !== "?").flatMap(entry => [entry.path, entry.from].filter(Boolean)));
    const unstaged = [...this.held].filter(path => stagedByHand.has(path));
    if (unstaged.length) await this.git.chunked(["reset", "-q"], unstaged);
    if (!stage.length && !stagedByHand.size) return 0;
    const forced = stage.filter(path => caseVariant.has(path)), plain = stage.filter(path => !caseVariant.has(path));
    if (forced.length) await this.git.run(["update-index", "--force-remove", "-z", "--stdin"], { input: Buffer.from(forced.map(path => `${path}\0`).join(""), "utf8") });
    if (plain.length) await this.git.run(["update-index", "--add", "--remove", "-z", "--stdin"], { input: Buffer.from(plain.map(path => `${path}\0`).join(""), "utf8") });
    const staged = await this.git.fields(["diff", "--cached", "--name-only", "-z"]);
    if (!staged.length) return 0;
    let trailer = "";
    try { trailer = String((await this.hooks.commitTrailer?.(staged)) || "").trim(); } catch { trailer = ""; }
    const message = ["-m", commitTitle(new Date(this.clock.now()), staged.length), ...(trailer ? ["-m", trailer] : [])];
    const token = randomBytes(32).toString("hex");
    const tokenFile = this.gitDir ? this.gitFile(COMMIT_TOKEN_REL.split("/").join(nodePath.sep)) : "";
    let result;
    try {
      if (tokenFile) {
        await this.fs.mkdir(nodePath.dirname(tokenFile), { recursive: true });
        await this.fs.writeFile(tokenFile, `${token}\n`, { mode: 0o600 });
      }
      result = await this.git.run(["commit", "-q", ...message], { ok: [0, 1], env: { ORBIT_SYNC_COMMIT_TOKEN: token } });
    } finally {
      if (tokenFile) await this.fs.unlink(tokenFile).catch(() => {});
    }
    if (result.code === 1) {
      const output = `${result.stdout.toString("utf8")}\n${result.stderr}`.trim();
      if (/nothing to commit|nothing added to commit|no changes added to commit/i.test(output)) return 0;
      throw new SyncStop("error", "A Git hook stopped the commit", output.slice(0, 2000));
    }
    try { this.hooks.afterCommit?.(staged); } catch {}
    this.stats.commits += 1; this.stats.files += staged.length; this.activity();
    return staged.length;
  }
  async trackedFiles(repo) {
    const head = repo ? (await this.tips(repo)).head : "";
    if (head && this.trackedCache?.head === head) return this.trackedCache;
    let tracked = null;
    if (head && this.trackedCache?.head) {
      const diff = await this.git.run(["diff-tree", "--no-commit-id", "--name-status", "-r", "-z", "--no-renames", this.trackedCache.head, head], { ok: [0, 128] });
      if (diff.code === 0) {
        tracked = new Set(this.trackedCache.tracked);
        const tokens = diff.stdout.toString("utf8").split("\0").filter(Boolean);
        for (let index = 0; index + 1 < tokens.length; index += 2) {
          const status = tokens[index][0], path = tokens[index + 1];
          if (status === "A") tracked.add(path);
          else if (status === "D") tracked.delete(path);
        }
      }
    }
    if (!tracked) tracked = new Set(await this.git.fields(["ls-tree", "-r", "-z", "--name-only", "HEAD"], { ok: [0, 128] }));
    const lower = new Map(), dotFolders = new Set();
    for (const path of tracked) { lower.set(path.toLowerCase(), path); const slash = path.indexOf("/"); if (slash > 0 && path[0] === ".") dotFolders.add(path.slice(0, slash)); }
    const value = { head, tracked, lower, dotFolders };
    this.trackedCache = head ? value : null;
    return value;
  }
  async accessStep(stage, candidates, tracked, entries) {
    try {
      const out = await this.step("access", () => this.holdAccess(stage, candidates, tracked, entries), () => ({ held: this.accessHeld?.size || 0 }));
      if (this.state.accessError?.kind === "step") this.set({ accessError: null });
      return out;
    } catch (error) {
      try { this.log?.error?.("sync.access-failed", error, { phase: "access", rulesSeen: Boolean(this.accessRulesSeen) }); } catch {}
      let guard = this.accessGuardNow?.rules ? this.accessGuardNow : this.lastAccessGuard?.rules ? this.lastAccessGuard : null;
      if (!guard) { try { guard = (await this.hooks.accessFallback?.()) || null; } catch { guard = null; } }
      const staging = new Set(stage), actionOf = this.actionOf(candidates, tracked), now = this.clock.now(), held = new Map();
      for (const [path, item] of this.pendingHeld || []) if (staging.has(path)) held.set(path, { path, action: actionOf(path), owners: [], reason: item.kind === "editor" ? "typing" : "merge", mixed: false, since: now });
      for (const entry of this.accessHeld?.values() || []) if (staging.has(entry.path) || (entry.from && staging.has(entry.from))) if (!held.has(entry.path)) held.set(entry.path, entry);
      if (guard?.rules) {
        try { for (const [path, entry] of this.pathRefusals(stage, actionOf, guard, held)) held.set(path, { ...entry, mixed: false, since: this.accessHeld?.get(path)?.since || now }); }
        catch { for (const path of stage) if (!held.has(path)) held.set(path, { path, action: actionOf(path), owners: [], reason: "rules", mixed: false, since: now }); }
      }
      this.set({ accessError: { kind: "step", at: now, error: String(error?.name || "Error"), kept: Boolean(guard?.rules) } });
      this.accessHeld = held;
      try { this.showHeld(); } catch {}
      const skip = new Set();
      for (const entry of held.values()) { skip.add(entry.path); if (entry.from) skip.add(entry.from); }
      return stage.filter(path => !skip.has(path));
    }
  }
  async holdDeletions(stage, candidates, tracked, raw) {
    const deletedOf = item => item.y === "D" || (item.x === "D" && item.y === " ");
    const gone = stage.filter(path => tracked.has(path) && deletedOf(candidates.get(path)) && !STORE_RECORD.test(storeCanon(path)));
    let lost = [];
    if (gone.length > MASS_DELETE) {
      if (this.deleteCheck?.raw === raw) lost = this.deleteCheck.lost;
      else {
        const added = stage.filter(path => !tracked.has(path) && !deletedOf(candidates.get(path)));
        const blobs = await this.headBlobs(gone), back = new Set(added.length ? (await this.hashFiles(added)).values() : []);
        lost = gone.filter(path => !back.has(blobs.get(path)));
        this.deleteCheck = { raw, lost };
      }
    } else this.deleteCheck = null;
    const waiting = lost.filter(path => !this.deleteGrant.has(path));
    if (waiting.length <= MASS_DELETE) {
      if (this.state.heldDeletes) this.set({ heldDeletes: null });
      this.heldDeletions = new Set();
      if (!lost.length) this.deleteGrant = new Set();
      return stage;
    }
    const first = !this.state.heldDeletes;
    this.heldDeletions = new Set(waiting);
    this.set({ heldDeletes: { at: this.state.heldDeletes?.at || this.clock.now(), count: waiting.length, paths: waiting.slice(0, 20) } });
    if (first) {
      try { this.log?.warn?.("sync.deletions-held", { count: waiting.length, deleted: gone.length, folders: [...new Set(waiting.map(path => path.split("/")[0]))].slice(0, 20) }); } catch {}
      try { this.hooks.onDeletionsHeld?.({ count: waiting.length }); } catch {}
    }
    return stage.filter(path => !this.heldDeletions.has(path));
  }
  async confirmDeletions() {
    for (const path of this.heldDeletions) this.deleteGrant.add(path);
    this.deleteCheck = null;
    try { this.log?.info?.("sync.deletions-confirmed", { count: this.heldDeletions.size }, { keep: true }); } catch {}
    return this.sync("manual");
  }
  async restoreDeletions() {
    const restored = await this.exclusive(async () => {
      await this.locate();
      if (await this.pausedUntil()) throw new Error("Sync is paused; resume it, then restore the files.");
      const paths = [];
      for (const path of this.heldDeletions) if (!(await this.lexists(path))) paths.push(path);
      if (paths.length) await this.git.chunked(["checkout", "HEAD"], paths);
      this.deleteCheck = null;
      try { this.log?.info?.("sync.deletions-restored", { count: paths.length }, { keep: true }); } catch {}
      return paths.length;
    });
    await this.sync("manual");
    return restored;
  }

  spellFolders(path, folders) {
    const parts = path.split("/"), name = parts.pop();
    let out = [];
    for (const part of parts) { const known = folders.get([...out, part].join("/").toLowerCase()); out = [...out, known ? known.split("/").pop() : part]; }
    return [...out, name].join("/");
  }
  async headBlobs(paths) {
    const out = new Map();
    for (let index = 0; index < paths.length; index += 200) {
      const text = await this.git.text(["ls-tree", "-z", "HEAD", "--", ...paths.slice(index, index + 200)], { ok: [0, 128] });
      for (const entry of text.split("\0")) { const match = /^\d+ blob ([0-9a-f]+)\t([\s\S]+)$/.exec(entry); if (match) out.set(match[2], match[1]); }
    }
    return out;
  }
  async hashFiles(paths) {
    const out = new Map(), list = paths.filter(path => !/[\r\n]/.test(path));
    if (!list.length) return out;
    try {
      const shas = (await this.git.text(["hash-object", "--stdin-paths"], { input: Buffer.from(list.map(path => `${path}\n`).join(""), "utf8") })).split("\n").filter(Boolean);
      if (shas.length === list.length) { list.forEach((path, index) => out.set(path, shas[index])); return out; }
    } catch {}
    for (const path of list) { try { out.set(path, (await this.git.trimmed(["hash-object", "--", path])) || ""); } catch {} }
    return out;
  }

  async integrate(repo, ahead) {
    const before = await this.git.trimmed(["rev-parse", "HEAD"]);
    let target = repo.tracking;
    if (ahead) { target = await this.step("merge", () => this.mergeInMemory(repo, before), () => this.mergeTiming); this.stats.merges += 1; }
    await this.checkPause();
    await this.onBranch(repo);
    let changing = null;
    const list = () => (changing ||= this.git.fields(["diff", "--name-only", "--no-renames", "-z", before, target]));
    const session = await this.openEditors(before, target, async () => { const paths = await list(); return [...paths, ...this.heldMoveTargets(new Set(paths))]; });
    const composing = this.composeWait(session);
    if (composing) {
      try { session.close?.(); } catch {}
      throw new SyncWait("The team changed a note you are typing in: it syncs as soon as the input method has finished.", composing.join("\n"));
    }
    let held = null;
    try { await this.settleDeferredForPull(list, session); held = await this.stageHeldForPull(before, target, list); }
    catch (error) { try { session?.close?.(); } catch {} throw error; }
    try {
      this.markSelfWrite(await list(), 3000);
      await this.git.run(["merge", "--ff-only", "--no-autostash", "--quiet", target]);
    } catch (error) {
      if (error?.code === "TIMEOUT") { try { this.log?.warn?.("sync.merge-timeout", { before, target }); } catch {} }
      try { session?.close?.(); } catch {}
      await this.unstageHeld(held);
      throw error;
    }
    this.stats.pulls += 1; this.activity();
    const changed = await this.git.fields(["diff", "--name-only", "-z", before, "HEAD"]);
    this.markSelfWrite(changed, 2000);
    if (changed.some(path => /^\.obsidian\//i.test(path))) {
      await this.verifyPulledObsidian(changed, before);
    }
    try { await this.settleHeld(held, session); }
    finally { await this.settleEditors(session, before, held); }
    if (changed.length) {
      if (this.privateSeen && (!this.privateDue || this.privateRetryAt)) {
        let deleted = true;
        try { deleted = (await this.git.fields(["diff", "--name-only", "--no-renames", "--diff-filter=D", "-z", before, "HEAD"])).length > 0; }
        catch { deleted = true; }
        if (deleted) { this.privateDue = true; this.privateRetryAt = 0; }
      }
      await this.hooks.afterIntegrate?.({ changed, before, git: this.git });
      if (changed.some(path => [1, 2].some(layout => within(path, storePath(layout, "conflicts"))))) this.hooks.onConflicts?.();
      if (this.accessHeld?.size && changed.some(path => /(?:^|\/)obsidian\/(?:access|sync)\.json$/i.test(path))) this.dirty = true;
      try { await this.noteAudit(before); } catch (error) { try { this.log?.warn?.("sync.access-audit-failed", { error: String(error?.name || "Error") }); } catch {} }
    }
    return changed;
  }
  async verifyPulledObsidian(changed, before) {
    const paths = changed.filter(path => /^\.obsidian\//i.test(path));
    if (!paths.length) return { verified: [], untrusted: [] };
    let result = null;
    if (this.hooks.verifyObsidian) {
      result = await this.hooks.verifyObsidian({ changed, before, git: this.git });
    } else {
      let maintainers = [];
      try { maintainers = (await this.hooks.maintainers?.()) || []; } catch { maintainers = []; }
      if (!maintainers.length) {
        for (const rel of ["Tools/obsidian/sync.json", "tools/obsidian/sync.json"]) {
          const syncBlob = await this.blobAt(`HEAD:${rel}`);
          if (!syncBlob) continue;
          try { const parsed = JSON.parse(syncBlob.toString("utf8")); if (Array.isArray(parsed?.maintainers)) { maintainers = parsed.maintainers; break; } } catch {}
        }
      }
      const members = (await this.hooks.members?.()) || [];
      const context = { signatures: new Map() };
      const untrusted = [];
      for (const path of paths) {
        const check = await verifyObsidianArtifact(this.git, path, maintainers, members, { context, checkWorktree: true });
        if (!check.trusted) untrusted.push({ ...check, path });
      }
      if (untrusted.length) {
        for (const item of untrusted) {
          const trustedSha = item.sha || item.trustedCommit || "";
          const restored = trustedSha ? await this.blobAt(`${trustedSha}:${item.path}`) : null;
          if (restored !== null) {
            await this.fs.mkdir(nodePath.dirname(this.workFile(item.path)), { recursive: true });
            await this.fs.writeFile(this.workFile(item.path), restored);
          } else {
            await this.fs.unlink(this.workFile(item.path)).catch(() => {});
          }
        }
      }
      result = { verified: paths, untrusted };
    }
    const rawRolled = Array.isArray(result) ? result : (result?.rolledBack || result?.untrusted || []);
    const rolled = rawRolled.map(item => (typeof item === "string" ? item : item?.path)).filter(Boolean);
    if (rolled.length) {
      this.markSelfWrite(rolled, 3000);
      const blobs = await this.headBlobs(rolled);
      for (const path of rolled) this.localRolledBack.set(path, blobs.get(path) || "");
    }
    return result;
  }
  async openEditors(before, target, list = () => this.git.fields(["diff", "--name-only", "--no-renames", "-z", before, target])) {
    if (!this.hooks.editors) return null;
    try {
      const session = await this.hooks.editors(list);
      if (session?.paths?.length) return session;
      session?.close?.();
    } catch {}
    return null;
  }
  composeWait(session) {
    let paths = [];
    try { paths = session?.composing?.() || []; } catch { paths = []; }
    if (!paths.length) { this.composeSince = 0; return null; }
    const now = this.clock.now();
    if (!this.composeSince) this.composeSince = now;
    if (now - this.composeSince < COMPOSE_WAIT_MS) return paths;
    try { this.log?.info?.("sync.compose-wait-over", { waited: now - this.composeSince, notes: paths.length }); } catch {}
    this.composeSince = 0;
    return null;
  }
  async settleEditors(session, before, held = null) {
    if (!session) return;
    const lf = text => String(text).replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
    const at = this.clock.now(), deadline = at + EDITOR_BUDGET_MS, records = [];
    let renames = null;
    const renamedTo = async path => {
      if (!renames) {
        renames = new Map();
        const fields = await this.git.fields(["diff", "-z", "-M", "--diff-filter=R", "--name-status", before, "HEAD"], { ok: [0, 128] });
        for (let i = 0; i + 2 < fields.length; i += 3) renames.set(fields[i + 1], fields[i + 2]);
      }
      return renames.get(path) || "";
    };
    try {
      for (const path of session.paths) {
        if (held?.paths?.includes(path)) continue;
        try {
          const base = await this.blobAt(`${before}:${path}`), theirs = await this.blobAt("HEAD:" + path);
          const baseText = base === null ? null : lf(base.toString("utf8"));
          if (theirs === null) {
            const state = await session.read(path);
            const seen = Array.isArray(state?.seen) ? state.seen : [];
            const editor = typeof state?.text === "string" ? lf(state.text) : null;
            const editorBase = typeof state?.base === "string" ? lf(state.base) : null;
            if (!seen.length && editor === null) continue;
            const localOutcome = this.mergeOpen({ path, baseText, theirsText: baseText ?? "", saves: seen, editor, editorBase, at });
            const localText = localOutcome ? localOutcome.text : (editor ?? lf(seen.at(-1) || ""));
            if (localText === (baseText ?? "")) continue;
            const newPath = await renamedTo(path);
            const newTheirs = newPath ? await this.blobAt("HEAD:" + newPath) : null;
            if (newPath && newTheirs !== null) {
              const newTheirsText = lf(newTheirs.toString("utf8"));
              const outcome = this.mergeOpen({ path: newPath, baseText, theirsText: newTheirsText, saves: seen, editor, editorBase, at });
              if (outcome) {
                await this.fs.mkdir(nodePath.dirname(this.workFile(newPath)), { recursive: true });
                await this.fs.writeFile(this.workFile(newPath), outcome.text, "utf8");
                try { await session.redirect?.(path, newPath, outcome.text); } catch {}
                for (const conflict of outcome.conflicts) records.push({ path: newPath, conflict, theirs: newTheirs, theirsPath: newPath });
                this.stats.editorMerges += 1; this.dirty = true;
                try { this.log?.info?.("sync.editor-merge-renamed", { from: path, to: newPath, conflicts: outcome.conflicts.length }, { keep: true }); } catch {}
              }
              continue;
            }
            await this.fs.mkdir(nodePath.dirname(this.workFile(path)), { recursive: true });
            await this.fs.writeFile(this.workFile(path), localText, "utf8");
            try { await session.write(path, localText, editor); } catch {}
            records.push({ path, conflict: { kind: "deleted", deletedBy: "theirs" }, theirs: Buffer.alloc(0), theirsPath: path });
            this.stats.editorMerges += 1; this.dirty = true;
            try { this.log?.info?.("sync.editor-merge-deleted", { path, deletedBy: "theirs" }, { keep: true }); } catch {}
            continue;
          }
          const theirsText = lf(theirs.toString("utf8"));
          let finished = false, changed = false, last = null;
          for (let attempt = 0; attempt < EDITOR_TRIES && !finished; attempt++) {
            if (attempt) { if (this.clock.now() >= deadline) break; await this.sleep(EDITOR_RETRY_MS); }
            let disk = null;
            try { disk = lf(await this.fs.readFile(this.workFile(path), "utf8")); } catch { disk = null; }
            const state = await session.read(path);
            if (!state) { finished = true; break; }
            const seen = Array.isArray(state.seen) ? state.seen : [], editor = typeof state.text === "string" ? lf(state.text) : null;
            if (!seen.length && editor === null) { finished = true; break; }
            const outcome = this.mergeOpen({ path, baseText, theirsText, saves: seen, editor, editorBase: typeof state.base === "string" ? lf(state.base) : null, at });
            if (!outcome) { finished = true; break; }
            last = outcome;
            if (disk === outcome.text && (editor === null || editor === outcome.text)) { finished = true; break; }
            let written;
            try { written = await session.write(path, outcome.text, editor); } catch { written = "changed"; }
            if (written === "changed") { changed = true; continue; }
            finished = true;
            if (!written) break;
            const raced = disk !== theirsText;
            this.stats.editorMerges += 1;
            if (raced) this.dirty = true; else this.markSelfWrite([path], 2000);
            try { this.log?.info?.("sync.editor-merge", { path, raced, conflicts: outcome.conflicts.length, saves: seen.length, tries: attempt + 1 }, { keep: raced || attempt > 0 }); } catch {}
          }
          if (finished && last) for (const conflict of last.conflicts) records.push({ path, conflict, theirs });
          else if (!finished && changed) await this.deferEditorMerge(path, before);
        } catch (error) {
          try { this.log?.warn?.("sync.editor-merge-failed", { path, error: String(error?.name || "Error") }); } catch {}
        }
      }
      if (records.length) await this.recordEditorConflicts(records, at);
    } finally { try { session.close?.(); } catch {} }
  }
  async recordEditorConflicts(list, at, { local = false } = {}) {
    try {
      const items = await this.conflictItems(list, at);
      if (!items.length) return;
      if (local) {
        await this.keepHeldConflicts(items);
        try { this.log?.info?.("sync.conflict", { count: items.length, editor: true, held: "kept", items: items.map(entry => ({ path: entry.item.path, kind: entry.item.kind })) }, { keep: true }); } catch {}
        return;
      }
      await this.writeConflicts(items);
      this.stats.conflicts += items.length; this.dirty = true;
      try { this.log?.info?.("sync.conflict", { count: items.length, editor: true, items: items.map(entry => ({ path: entry.item.path, kind: entry.item.kind })) }, { keep: true }); } catch {}
      this.hooks.onConflicts?.(items.map(entry => entry.item));
    } catch (error) {
      try { this.log?.warn?.("sync.editor-conflict-failed", { error: String(error?.name || "Error") }); } catch {}
    }
  }
  async authorsFor(rev, paths, members = []) {
    const out = new Map(), unique = [...new Set(paths.filter(Boolean))];
    if (!unique.length) return out;
    const headLine = (await this.git.text(["log", "-1", "--format=%ae%x00%an", rev], { ok: [0, 128] })).trim();
    const [hEmail, hName] = headLine.split("\0");
    const fallbackLogin = loginOf(hEmail, hName, members);
    if (unique.length === 1) {
      const target = unique[0];
      const line = (await this.git.text(["log", "-1", "--format=%ae%x00%an", rev, "--", target], { ok: [0, 128] })).trim();
      const [email, name] = (line || headLine).split("\0");
      out.set(target, loginOf(email, name, members));
      return out;
    }
    const missing = new Set(unique);
    for (const batch of chunksOf(unique)) {
      const log = await this.git.text(["log", "-z", "-n", "500", "--format=%x1e%ae%x1f%an%x1f", "--name-only", rev, "--", ...batch], { ok: [0, 128] });
      for (const rec of log.split("\x1e")) {
        if (!rec) continue;
        const fields = rec.split("\x1f");
        if (fields.length < 3) continue;
        const [email, name] = fields;
        const login = loginOf(email, name, members);
        const files = fields.slice(2).join("\x1f").split("\0").map(item => item.replace(/^\n+/, "")).filter(Boolean);
        for (const file of files) if (missing.delete(file)) out.set(file, login);
        if (!missing.size) break;
      }
      if (!missing.size) break;
    }
    for (const file of missing) {
      const line = (await this.git.text(["log", "-1", "--format=%ae%x00%an", rev, "--", file], { ok: [0, 128] })).trim();
      if (line) { const [email, name] = line.split("\0"); out.set(file, loginOf(email, name, members)); }
      else out.set(file, fallbackLogin);
    }
    return out;
  }
  async readBlobs(shas) {
    const out = new Map(), unique = [...new Set(shas.filter(sha => typeof sha === "string" && /^[0-9a-f]{40,64}$/.test(sha)))];
    const maxBytes = Number.isFinite(this.settings?.maxBytes) ? this.settings.maxBytes : MAX_BYTES;
    const BATCH = 200;
    for (let index = 0; index < unique.length; index += BATCH) {
      const batch = unique.slice(index, index + BATCH);
      const { stdout } = await this.git.run(["cat-file", "--batch"], { input: Buffer.from(batch.map(sha => `${sha}\n`).join(""), "utf8") });
      let at = 0;
      for (const sha of batch) {
        const end = stdout.indexOf(10, at);
        if (end < 0) break;
        const match = /^[0-9a-f]+ (\w+) (\d+)$/.exec(stdout.subarray(at, end).toString("utf8"));
        at = end + 1;
        if (!match) continue;
        const size = Number(match[2]);
        if (match[1] === "blob" && size <= maxBytes) out.set(sha, Buffer.from(stdout.subarray(at, at + size)));
        at += size + 1;
      }
    }
    return out;
  }
  async conflictItems(list, at) {
    const members = (await this.hooks.members?.()) || [], oursLogin = await this.localLogin(), items = [];
    const authors = await this.authorsFor("HEAD", list.map(entry => entry.theirsPath || entry.path), members);
    const byPath = new Map();
    for (const entry of list) {
      if (!byPath.has(entry.path)) byPath.set(entry.path, []);
      byPath.get(entry.path).push(entry);
    }
    for (const [path, entries] of byPath) {
      const limit = entries.length > 100 ? 100 : entries.length;
      for (let index = 0; index < limit; index++) {
        const { conflict, theirs, theirsPath } = entries[index];
        const item = { schema: 1, id: randomUUID(), path, kind: conflict.kind, at, line: conflict.line || 0, from: conflict.from || 0, to: conflict.to || 0,
          quote: conflict.quote || "", prefix: conflict.prefix || "", suffix: conflict.suffix || "", base: conflict.base || "", ours: conflict.ours || "", theirs: conflict.theirs || "",
          oursLogin, theirsLogin: authors.get(theirsPath || path) || "", copyPath: "" };
        if (conflict.pointer !== undefined) item.pointer = conflict.pointer;
        if (conflict.deletedBy) item.deletedBy = conflict.deletedBy;
        let copy = null;
        if (["quote", "base", "ours", "theirs"].some(key => capText(item[key]) === null)) {
          item.copyPath = copyPath(path, item.theirsLogin, new Date(at)); copy = theirs;
          for (const key of ["quote", "base", "ours", "theirs"]) item[key] = capText(item[key]) ?? "";
        }
        items.push({ item, copy });
      }
      if (entries.length > limit) {
        const first = entries[limit], theirsLogin = authors.get(first.theirsPath || path) || "";
        const item = { schema: 1, id: randomUUID(), path, kind: "text", at, line: first.conflict.line || 0, from: first.conflict.from || 0, to: first.conflict.to || 0,
          quote: "", prefix: "", suffix: "", base: "", ours: "", theirs: "", oursLogin, theirsLogin,
          copyPath: copyPath(path, theirsLogin, new Date(at)) };
        items.push({ item, copy: first.theirs });
      }
    }
    return items;
  }
  async writeConflicts(items) {
    if (!items.length) return [];
    let folder = typeof this.settings.conflictFolder === "function" ? this.settings.conflictFolder() : this.settings.conflictFolder;
    folder = await this.spellIn("HEAD", folder);
    await this.fs.mkdir(this.workFile(folder), { recursive: true });
    const written = [];
    for (const { item, copy } of items) {
      if (item.copyPath && copy) { await this.fs.mkdir(nodePath.dirname(this.workFile(item.copyPath)), { recursive: true }); await this.fs.writeFile(this.workFile(item.copyPath), copy); written.push(item.copyPath); }
      await this.fs.writeFile(this.workFile(`${folder}/${item.id}.json`), JSON.stringify(item, null, 2) + "\n");
      written.push(`${folder}/${item.id}.json`);
    }
    return written;
  }
  async mergeInMemory(repo, before) {
    const timing = this.mergeTiming = { tree: 0, resolve: 0, index: 0, verify: 0, paths: 0 };
    let mark = this.clock.now();
    const lap = name => { const now = this.clock.now(); timing[name] = now - mark; mark = now; };
    const theirs = await this.git.trimmed(["rev-parse", repo.tracking]);
    const result = await this.git.run(["-c", "merge.directoryRenames=false", "merge-tree", "--write-tree", "-z", "--no-messages", before, theirs], { ok: [0, 1] });
    const fields = result.stdout.toString("utf8").split("\0"), tree = fields[0];
    const mergeBase = (await this.git.run(["merge-base", before, theirs], { ok: [0, 1] })).stdout.toString("utf8").trim();
    if (!mergeBase) throw new Error("The local and remote histories share no commit.");
    const index = this.gitFile(`${INDEX}${randomUUID()}`), env = { GIT_INDEX_FILE: index }, touched = new Set();
    try {
      await this.git.run(["read-tree", tree], { env });
      const stages = new Map();
      for (const entry of fields.slice(1)) {
        if (!entry) break;
        this.addStage(stages, entry);
      }
      lap("tree");
      const pending = new Map(), diffs = {}, zero = "0".repeat(before.length);
      const write = (path, entry) => { pending.set(path, entry); touched.add(path); };
      await this.resolve({ stages, ours: before, theirs, mergeBase, touched, tree, diffs,
        read: async path => this.blobAt(`${tree}:${path}`),
        put: async (path, content, mode) => write(path, `${fileMode(mode)} ${await this.hashBlob(path, content)}`),
        putEntry: async (path, mode, sha) => write(path, `${mode} ${sha}`),
        drop: async path => write(path, `0 ${zero}`) });
      timing.paths = pending.size; lap("resolve");
      if (pending.size) await this.git.run(["update-index", "-z", "--index-info"], { env, input: Buffer.from([...pending].map(([path, entry]) => `${entry}\t${path}\0`).join(""), "utf8") });
      const merged = await this.git.trimmed(["write-tree"], { env });
      lap("index");
      await this.verifyMerge({ merged, before, theirs, mergeBase, touched, diffs });
      lap("verify");
      const message = `Merge remote-tracking branch '${repo.remote}/${repo.remoteBranch}' into ${repo.branch}`;
      return await this.git.trimmed(["commit-tree", merged, "-p", before, "-p", theirs, "-m", message]);
    } finally { await this.fs.unlink(index).catch(() => {}); }
  }
  async verifyMerge({ merged, before, theirs, mergeBase, touched, diffs = {} }) {
    const names = async (a, b) => new Set(await this.git.fields(["diff", "--name-only", "--no-renames", "-z", a, b]));
    const changed = new Set([...(diffs.theirs || await names(mergeBase, theirs)), ...(diffs.ours || await names(mergeBase, before)), ...touched]);
    const stray = [...(await names(before, merged)), ...(await names(theirs, merged))].filter(path => !changed.has(path));
    if (stray.length) throw new Error(`The merge check failed; nothing was changed. Unexpected paths: ${[...new Set(stray)].slice(0, 5).join(", ")}`);
  }
  addStage(stages, entry) {
    const match = /^(\d+) ([0-9a-f]+) (\d)\t([\s\S]+)$/.exec(entry);
    if (!match) return;
    const [, mode, sha, stage, path] = match;
    if (!stages.has(path)) stages.set(path, {});
    stages.get(path)[stage] = { mode, sha };
  }
  async blobAt(spec) { const result = await this.git.run(["cat-file", "blob", spec], { ok: [0, 128] }); return result.code === 0 ? result.stdout : null; }
  async present(rev, path) { return (await this.git.run(["cat-file", "-e", `${rev}:${path}`], { ok: [0, 1, 128] })).code === 0; }
  async storeMarker(rev) {
    const marker = markerPath(), rest = marker.slice(marker.indexOf("/"));
    for (const top of AGENT_FOLDERS.store) if (await this.present(rev, `${top}${rest}`)) return true;
    return false;
  }
  async spellIn(treeish, folder) {
    if (!agentFolderOf(folder)) return folder;
    const [top, ...rest] = folder.split("/");
    const names = await this.git.fields(["ls-tree", "-z", "--name-only", treeish], { ok: [0, 128] });
    const found = names.find(name => name.toLowerCase() === top.toLowerCase());
    return found ? [found, ...rest].join("/") : folder;
  }
  async hashBlob(path, content) { return (await this.git.text(["hash-object", "-w", "--stdin", `--path=${path}`], { input: content })).trim(); }
  async resolve({ stages, ours, theirs, mergeBase, touched, tree = null, diffs = {}, read, put, putEntry, drop }) {
    const members = (await this.hooks.members?.()) || [], records = [], at = this.clock.now();
    const allShas = [], authorQueriesOurs = [], authorQueriesTheirs = [];
    for (const [path, entry] of stages) {
      if (entry[1]?.sha) allShas.push(entry[1].sha);
      if (entry[2]?.sha) allShas.push(entry[2].sha);
      if (entry[3]?.sha) allShas.push(entry[3].sha);
      authorQueriesOurs.push(path);
      authorQueriesTheirs.push(path);
    }
    const blobCache = allShas.length ? await this.readBlobs(allShas) : new Map();
    const authorCache = new Map([[ours, await this.authorsFor(ours, authorQueriesOurs, members)], [theirs, await this.authorsFor(theirs, authorQueriesTheirs, members)]]);
    const author = async (rev, path) => {
      const map = authorCache.get(rev);
      if (map?.has(path)) return map.get(path);
      let line = (await this.git.text(["log", "-1", "--format=%ae%x00%an", rev, "--", path], { ok: [0, 128] })).trim();
      if (!line) line = (await this.git.text(["log", "-1", "--format=%ae%x00%an", rev], { ok: [0, 128] })).trim();
      const [email, name] = line.split("\0");
      const login = loginOf(email, name, members);
      if (map) map.set(path, login);
      return login;
    };
    const record = async (path, conflict) => {
      const item = { schema: 1, id: randomUUID(), path, kind: conflict.kind, at, line: conflict.line || 0, from: conflict.from || 0, to: conflict.to || 0,
        quote: conflict.quote || "", prefix: conflict.prefix || "", suffix: conflict.suffix || "", base: conflict.base || "", ours: conflict.ours || "", theirs: conflict.theirs || "",
        oursLogin: await author(ours, conflict.oursPath || path), theirsLogin: await author(theirs, conflict.theirsPath || path), copyPath: conflict.copyPath || "" };
      if (conflict.pointer !== undefined) item.pointer = conflict.pointer;
      if (conflict.deletedBy) item.deletedBy = conflict.deletedBy;
      records.push(item);
      return item;
    };
    const newerSide = async path => {
      const time = async rev => Number((await this.git.text(["log", "-1", "--format=%ct", rev, "--", path], { ok: [0, 128] })).trim()) || 0;
      return (await time(theirs)) > (await time(ours)) ? "theirs" : "ours";
    };
    const markerOurs = await this.storeMarker(ours), markerTheirs = await this.storeMarker(theirs), moved = markerOurs || markerTheirs;
    const derived = (path, base) => { try { return (moved && inLayout(storeCanon(path), 1)) || Boolean(this.settings.derived?.(path, base)); } catch { return false; } };
    const merge = async (path, base, mine, other, mode) => {
      if (diagnosticsPath(path)) { if (mine === null && other === null) await drop(path); else await put(path, unionLines(mine, other), mode); return; }
      let result = mergeFile({ path, base, ours: mine, theirs: other, now: new Date(at) }), theirsLogin = "";
      const settled = !result.conflicts.length && !result.copies.length;
      if (!settled && !derived(path, base)) {
        theirsLogin = await author(theirs, path);
        if (result.copies.length) result = mergeFile({ path, base, ours: mine, theirs: other, theirsLogin, now: new Date(at) });
      }
      if (!settled && derived(path, base)) {
        const keep = (await newerSide(path)) === "theirs" ? other : mine;
        if (keep === null) await drop(path); else await put(path, keep, mode);
        return;
      }
      if (result.content === null) await drop(path); else await put(path, result.content, mode);
      for (const copy of result.copies) await put(copy.path, copy.content, "100644");
      for (const conflict of result.conflicts) {
        const item = await record(path, conflict);
        if (["quote", "base", "ours", "theirs"].some(key => capText(item[key]) === null) && other) {
          if (!item.copyPath) { item.copyPath = copyPath(path, theirsLogin, new Date(at)); await put(item.copyPath, other, "100644"); }
          for (const key of ["quote", "base", "ours", "theirs"]) item[key] = capText(item[key]) ?? "";
        }
      }
    };
    let ids = null;
    const deviceSide = async (path, device) => {
      if (!ids) { try { ids = new Set(((await this.hooks.devices?.()) || []).filter(id => typeof id === "string" && id).map(id => id.toLowerCase())); } catch { ids = new Set(); } }
      if (ids.has(device)) return "ours";
      return [...ids].some(id => (id.length === 36) === (device.length === 36)) ? "theirs" : newerSide(path);
    };
    const blob = async entry => (!entry ? null : blobCache.get(entry.sha) ?? (await this.git.run(["cat-file", "blob", entry.sha])).stdout);
    for (const [path, entry] of stages) {
      const [base, mine, other] = [entry[1], entry[2], entry[3]];
      const device = deviceFile(path);
      if (device && ![base, mine, other].some(item => item && SPECIAL.has(item.mode))) {
        const keep = (await deviceSide(path, device)) === "ours" ? mine : other;
        if (keep) await putEntry(path, fileMode(keep.mode), keep.sha); else await drop(path);
        continue;
      }
      if ([base, mine, other].some(item => item && SPECIAL.has(item.mode))) {
        const keep = mine || other;
        if (keep) await putEntry(path, keep.mode, keep.sha); else await drop(path);
        await record(path, { kind: "special" });
        continue;
      }
      const aside = /^(.*[^/])~[^/~]+$/.exec(path);
      if (aside && !base && !(mine && other) && !(await this.present(ours, path)) && !(await this.present(theirs, path))) {
        const keep = mine || other, side = mine ? ours : theirs, original = aside[1];
        const copy = copyPath(original, await author(side, original), new Date(at));
        await drop(path); await putEntry(copy, fileMode(keep.mode), keep.sha); touched.add(original);
        await record(original, { kind: "moved", copyPath: copy });
        continue;
      }
      if (base && !mine !== !other && markerOurs !== markerTheirs && inLayout(storeCanon(path), 2) && (mine ? markerOurs : markerTheirs)) {
        await drop(path);
        continue;
      }
      if (base && !mine !== !other) {
        const keep = mine || other;
        await putEntry(path, fileMode(keep.mode), keep.sha);
        if (!derived(path)) await record(path, { kind: "deleted", deletedBy: mine ? "theirs" : "ours" });
        continue;
      }
      await merge(path, await blob(base), await blob(mine), await blob(other), (mine || other || base).mode);
    }
    const changedHere = diffs.ours = new Set(await this.git.fields(["diff", "--name-only", "--no-renames", "-z", mergeBase, ours]));
    diffs.theirs = await this.git.fields(["diff", "--name-only", "--no-renames", "-z", mergeBase, theirs]);
    for (const path of diffs.theirs) {
      if (!changedHere.has(path) || stages.has(path)) continue;
      const device = deviceFile(path);
      if (device) {
        const keep = await this.blobAt(`${(await deviceSide(path, device)) === "ours" ? ours : theirs}:${path}`);
        if (keep === null) await drop(path); else await put(path, keep, "100644");
        continue;
      }
      const ext = extension(path);
      if (!["json", "canvas", "excalidraw.md"].includes(ext)) continue;
      const merged = await read(path);
      if (merged === null) continue;
      if (ext !== "excalidraw.md") { try { JSON.parse(merged.toString("utf8")); continue; } catch {} }
      await merge(path, await this.blobAt(`${mergeBase}:${path}`), await this.blobAt(`${ours}:${path}`), await this.blobAt(`${theirs}:${path}`), "100644");
    }
    let folder = typeof this.settings.conflictFolder === "function" ? this.settings.conflictFolder() : this.settings.conflictFolder;
    if (records.length && tree) folder = await this.spellIn(tree, folder);
    for (const item of records) await put(`${folder}/${item.id}.json`, Buffer.from(JSON.stringify(item, null, 2) + "\n", "utf8"), "100644");
    if (records.length) {
      this.stats.conflicts += records.length;
      try { this.log?.info?.("sync.conflict", { count: records.length, items: records.slice(0, 20).map(item => ({ path: item.path, kind: item.kind })) }, { keep: true }); } catch {}
      this.hooks.onConflicts?.(records);
    }
    return records;
  }
}

for (const part of [ProtectPart, PrivatePart, LocalPart, AccessPart]) {
  for (const name of Object.getOwnPropertyNames(part.prototype)) if (name !== "constructor") Object.defineProperty(SyncEngine.prototype, name, Object.getOwnPropertyDescriptor(part.prototype, name));
}

module.exports = { deviceFile, lazyPath, scrubText, scrubCredentials, SyncEngine, SyncStop, commitTitle, invalidName, parseStatus, overwrittenPaths, collapseSkipped, loginOf, versionAtLeast, PAUSE, HOT_MS, DERIVED, MASS_DELETE, unsharedName };
