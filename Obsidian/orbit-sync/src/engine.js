"use strict";

// The Orbit Sync cycle: commit local changes, fetch, integrate (fast-forward, or a merge built in Git's object database
// with every conflict resolved in JavaScript), push, and retry push races. No Obsidian imports: the plugin injects Git, the
// file system, the clock and the editor hooks, so a Node script can drive the same engine against scratch repositories.
const nodePath = require("node:path");
const { randomUUID } = require("node:crypto");
const { classify } = require("./git");
const { mergeFile, copyPath, extension } = require("./merge");
// The store layout module is used through its object: from Orbit Collab 0.1.0 its marker and root follow the vault's
// spelling (MARKER is a live getter, markerPath() the call), so nothing is copied out of it at load time.
const layoutModule = require("../../orbit-collab-core/store-layout");
const { storePath, place, inLayout, currentLayout } = layoutModule;
const { AGENT_FOLDERS, agentFolderOf } = require("../../orbit-collab-core/vault-paths");
const { isProtected, topOf, keptFolder, KEPT_DIR } = require("./protection");
const { kindOf, isZip, topLevelNames, destination, candidateFolders, topmost, nfc, pathKey, KEYNOTE_MIN_BYTES, MOVES_LOG, RETRY_MS: PRIVATE_RETRY_MS, RETRY_STEPS: PRIVATE_RETRY_STEPS } = require("./private-sort");
const markerPath = () => (typeof layoutModule.markerPath === "function" ? layoutModule.markerPath() : layoutModule.MARKER);
// The store root is collaboration/ in store layout 2 and becomes Collaboration/ in TeamHub (a case-only rename after every
// device runs Orbit Collab 0.1.0); a device may keep either spelling on disk while Git has the other. Store rules compare
// the canonical lowercase form (store-layout canonicalPath) or with the case-aware within; whatever the engine writes into
// a tree takes that tree's spelling. The local fallbacks keep this file working with a core that lacks those helpers.
const STORE_TOP = /^collaboration(?=\/|$)/i;
const storeCanon = typeof layoutModule.canonicalPath === "function" ? layoutModule.canonicalPath
  : path => (typeof path === "string" && STORE_TOP.test(path) ? `collaboration${path.slice("collaboration".length)}` : path);
// Whether `path` is `folder` or inside it, with a store root compared without regard to case.
const within = typeof layoutModule.within === "function" && typeof layoutModule.canonicalPath === "function" ? (path, folder) => layoutModule.within(path, folder)
  : (path, folder) => typeof path === "string" && typeof folder === "string" && (storeCanon(path) === storeCanon(folder) || storeCanon(path).startsWith(`${storeCanon(folder)}/`));

const PAUSE = "orbit-sync.pause", INDEX = "orbit-sync-index-", STALE_LOCK = 10 * 60000, MIN_GIT = [2, 38];
// One cycle per vault at a time, across engine instances and plugin reloads in this window.
const LOCKS = Symbol.for("orbit-sync.locks");
const BACKOFF = [10000, 30000, 60000, 300000], AUTH_RETRY = 300000, ERROR_RETRY = 60000, PUSH_TRIES = 6;
const DEBOUNCE = 3000, MAX_WAIT = 15000, MAX_BYTES = 50 * 1048576, CAP = 20480;
// Adaptive fetch: fetchMs (10 s) while the window is focused and the person was active in the last ACTIVE_MS; IDLE_FETCH_MS
// when idle or hidden. A full `git status` runs only after a vault event, at most every FULL_CHECK_MS as a safety net
// (changes Obsidian does not report, such as files under hidden folders written by other tools), and on request.
const IDLE_FETCH_MS = 60000, FULL_CHECK_MS = 120000, PAUSE_POLL_MS = 60000;
// Phases slower than this are recorded on their own in the diagnostics; faster ones only count in the summary.
const SLOW = { fetch: 5000, push: 5000, merge: 2000, commit: 2000, integrate: 3000, protect: 1000, private: 2000, cycle: 15000 };
const SUMMARY_MS = 30 * 60000;
// Reasons that always run a full status; MANUAL ones also commit waiting store-state changes at once.
const FORCED = new Set(["startup", "manual", "resume", "lock removed"]), MANUAL = new Set(["manual", "resume"]);
// Text for diagnostics without credentials: a remote URL with a user or token loses it.
// Text for diagnostics without local details: URL credentials, the vault's and the home folder's absolute paths (as
// <vault> and ~) and e-mail addresses go.
function scrubText(text, roots = []) {
  let value = String(text || "").replace(/(\b[a-z][a-z0-9+.-]*:\/\/)[^/@\s]+@/gi, "$1***@");
  for (const [root, label] of roots) {
    if (!root || root.length < 2) continue;
    for (const form of new Set([root, root.replace(/\\/g, "/")])) value = value.split(form).join(label);
  }
  return value.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "<email>").slice(0, 2000);
}
const homeDir = () => { try { return require("node:os").homedir(); } catch { return ""; } };
const scrubSecrets = text => scrubText(text);
// While the note in front is "hot" (another member changed it in the last minutes or is editing it), the fetch timer runs
// this often instead of every fetchMs. Only the delay after a successful cycle is shortened; backoffs stay as they are.
const HOT_MS = 3000;
// Derived files that a later scan rewrites anyway: a merge that would conflict keeps the newer side whole, silently.
// Index snapshots and the members file always; the store's seed files (its README pages and tasks.base, written by
// every device at startup) only when both sides created them independently (no common version), so a later edit by a
// person still gets a record. `base` is the merge base's content, or null.
// Layout 2 (collaboration/) nests its README pages one level deeper and keeps tasks.base in records/. Once the store moved
// (the marker on either side of a merge, or in the active layout), paths under the legacy root merge like derived files
// too: older builds may still write there, and the tidy pass moves or drops what they wrote (store-move.js).
const SEED = [/^Agent\/collaboration\/(?:(?:[^/]+\/)?README\.md|tasks\.base)$/, /^collaboration\/(?:(?:[^/]+\/){0,2}README\.md|records\/tasks\.base)$/];
// Diagnostics files (diagnostics.js): <store>/log/diagnostics/<YYYY-MM>/<login>--<device>.jsonl, appended by the one device
// in the name. Never a conflict record, a copy or a to-do; a merge keeps both sides' lines (union).
const DIAGNOSTICS = /^(?:collaboration\/log|Agent\/collaboration)\/diagnostics\/\d{4}-\d{2}\/[^/]+\.jsonl$/;
const diagnosticsPath = path => DIAGNOSTICS.test(storeCanon(path));
// Ours' lines, then theirs' lines that ours lacks, in their order (each file has one appender, so nothing reorders).
function unionLines(mine, other) {
  const text = buffer => (buffer ? buffer.toString("utf8") : "");
  const ours = text(mine).split("\n").filter(Boolean), seen = new Set(ours), out = [...ours];
  for (const line of text(other).split("\n").filter(Boolean)) if (!seen.has(line)) { seen.add(line); out.push(line); }
  return Buffer.from(out.length ? `${out.join("\n")}\n` : "", "utf8");
}
// The store catalog (store-catalog.js), rewritten by the maintainers' devices whenever it differs.
const CATALOG = /^(?:collaboration|Agent\/collaboration)\/catalog\.json$/;
const DERIVED = (path, base = undefined) => {
  const canon = storeCanon(path);
  return diagnosticsPath(path) || [1, 2].some(layout => within(path, storePath(layout, "index")) && canon.endsWith(".json") || storeCanon(storePath(layout, "members")) === canon)
    || CATALOG.test(canon) || (base === null && SEED.some(pattern => pattern.test(canon))) || (currentLayout() === 2 && inLayout(canon, 1));
};
// Store files that only say what a device or an account knows (read marks, open tabs, device records, anchors, index
// snapshots, observation history, diagnostics). Plugins rewrite them after every pull, which made a third of TeamHub's
// commits (2,933 in two days, 815 of them only such files). A change to nothing but these waits up to LAZY_MS and then
// goes into one commit, or rides along with the next change of a note. Nothing else waits.
const LAZY = /^(?:collaboration\/(?:state\/(?:accounts|devices|anchors|index)|log\/(?:history|diagnostics))|Agent\/collaboration\/(?:accounts|devices|anchors|index|history))\//;
const lazyPath = path => LAZY.test(storeCanon(path));
const LAZY_MS = 60000;
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i;
// Executable binaries (and macOS .app bundles) are never committed when new: they are tool output, not team content.
const EXECUTABLE = /\.(exe|dll|msi|dmg|pkg|so|dylib)$/i, APP_BUNDLE = /(^|\/)[^/]+\.app\/Contents\//i;
// A new file the vault should not share by accident: inside a new hidden top-level folder (an agent's scratch folder,
// a tool's cache) or an executable. Tracked hidden folders (.obsidian/, .github/, .agents/) keep working; sharing a new
// one takes a commit by hand or a .gitignore exception. Such files are only left uncommitted, never deleted.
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
// The title Obsidian Git used: `docs(sync): YYYY-MM-DD HH:mm:ss Z · n files`, Z like +08:00.
function commitTitle(date, count) {
  const offset = -date.getTimezoneOffset(), sign = offset >= 0 ? "+" : "-", size = Math.abs(offset);
  const stamp = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())} ${sign}${pad(Math.floor(size / 60))}:${pad(size % 60)}`;
  return `docs(sync): ${stamp} · ${count} files`;
}
// A path segment Windows cannot create stops the whole pull on Windows devices, so such files never get committed.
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
    // A rename or copy, staged (X) or in the working tree (Y, intent-to-add), is followed by its source path.
    if ("RC".includes(entry.x) || "RC".includes(entry.y)) entry.from = fields[++index];
    entries.push(entry);
  }
  return entries;
}
const UNMERGED = new Set(["DD", "AU", "UD", "UA", "DU", "AA", "UU"]);
// The paths Git lists under "would be overwritten by merge" (tab-indented; C-quoted when they hold quotes or controls).
function overwrittenPaths(text) {
  const unquote = value => (!value.startsWith('"') ? value : Buffer.from(value.slice(1, -1).replace(/\\([0-7]{3})|\\(.)/g, (all, octal, char) =>
    octal ? String.fromCharCode(parseInt(octal, 8)) : ({ n: "\n", t: "\t", '"': '"', "\\": "\\" }[char] ?? char)), "latin1").toString("utf8"));
  return String(text || "").split(/\r?\n/).filter(line => line.startsWith("\t")).map(line => unquote(line.slice(1).trimEnd())).filter(Boolean);
}
// GitHub noreply addresses carry the login; the members file maps names for everything else.
// Logins keep the members file's spelling (sample-reviewer); matching is case-insensitive.
function loginOf(email, name, members = []) {
  const match = /^(?:\d+\+)?([^@]+)@users\.noreply\.github\.com$/i.exec(String(email || "").trim());
  const keys = match ? [match[1]] : [String(name || "").trim(), String(email || "").split("@")[0]];
  const member = members.find(item => [item.id, item.label].some(value => value && keys.some(key => key && String(value).toLowerCase() === key.toLowerCase())));
  return member ? String(member.id) : keys.find(Boolean) || "unknown";
}
// A cycle that stops on purpose: paused between steps, the branch changed, a hook refused the commit.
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
  // options: { git, fs (fs.promises), root, clock: { now, setTimeout, clearTimeout, random }, hooks, settings }
  constructor({ git, fs, root, clock = {}, hooks = {}, settings = {} }) {
    this.git = git; this.fs = fs; this.root = root; this.hooks = hooks;
    this.clock = { now: () => Date.now(), setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: id => clearTimeout(id), random: Math.random, ...clock };
    // conflictFolder may be a function: the folder of the store layout active when a record is written.
    this.settings = { fetchMs: 10000, conflictFolder: () => place("conflicts"), maxBytes: MAX_BYTES, derived: DERIVED, ...settings };
    this.state = { state: "idle", message: "", detail: "", at: 0, ahead: 0, behind: 0, skipped: [], setAside: [], kept: null, privateSort: null, paused: null, next: 0, branch: "", upstream: "", staleLock: false };
    this.held = new Set();
    // The private sort (sortPrivate): due at startup; `privateSeen` is the folder of the last run ("" while it is off).
    this.privateDue = true; this.privateSeen = ""; this.privateRetryAt = 0; this.privateFailures = 0; this.privateLogged = new Set();
    this.failures = 0; this.running = null; this.again = false; this.stopped = true; this.timer = null; this.touchTimer = null; this.firstTouch = 0;
    // Work avoided while nothing happened: `dirty` is set by every vault event (touch, markDirty) and cleared by a status
    // that found nothing left to commit; the counts are reused while HEAD and the remote branch stay the same.
    this.dirty = true; this.lastFull = 0; this.lazySince = 0; this.lazyTimer = null; this.changedDuring = false;
    this.countsKey = ""; this.countsValue = null; this.upstreamCache = null;
    // Diagnostics (orbit-collab-core/diagnostics.js logger, optional) and the counters of the periodic summary.
    this.log = this.settings.log || null; this.phase = ""; this.lastFailure = "";
    this.resetStats();
  }
  resetStats() {
    this.stats = { since: this.clock.now(), cycles: 0, git: 0, commits: 0, files: 0, lazyDeferred: 0, statusSkipped: 0, fetches: 0, pulls: 0, merges: 0, pushes: 0, conflicts: 0, kept: 0, errors: 0, phases: {} };
  }
  // Counts one Git process (the plugin's execFile wrapper calls it).
  countGit() { this.stats.git += 1; }
  status() { return { ...this.state, skipped: [...this.state.skipped], setAside: [...this.state.setAside], running: Boolean(this.running) }; }
  set(patch) { Object.assign(this.state, patch); this.hooks.onStatus?.(this.status()); }
  sleep(ms) { return new Promise(resolve => this.clock.setTimeout(resolve, ms)); }

  // Scheduling: one cycle at a time, a fetch timer, and debounced vault changes (3 s, at most 15 s while edits continue).
  start() { this.stopped = false; return this.sync("startup"); }
  stop() {
    this.stopped = true; this.clock.clearTimeout(this.timer); this.clock.clearTimeout(this.touchTimer); this.clock.clearTimeout(this.lazyTimer);
    this.timer = this.touchTimer = this.lazyTimer = null;
    this.summary(true);
  }
  schedule(delay, reason = "timer") {
    if (this.stopped) return;
    this.clock.clearTimeout(this.timer);
    this.set({ next: this.clock.now() + delay });
    this.timer = this.clock.setTimeout(() => { this.timer = null; void this.sync(reason); }, delay);
  }
  // The person is back (focus, input after an idle spell): fetch soon instead of waiting for the slow idle interval.
  wake(reason = "focus") {
    if (this.stopped || this.running || ["offline", "auth", "unsupported", "error", "paused"].includes(this.state.state)) return;
    if (this.state.next && this.state.next - this.clock.now() <= this.settings.fetchMs) return;
    this.schedule(0, reason);
  }
  // A file changed that Obsidian reported only as a raw event (hidden folders, the configuration folder): the next cycle
  // runs a full status, without starting one now.
  markDirty() { this.dirty = true; }
  // The delay after a successful cycle: the fetch interval while the person is active, the idle interval otherwise.
  idleDelay() {
    let active = true;
    try { active = this.hooks.active ? this.hooks.active() !== false : true; } catch { active = true; }
    return active ? this.settings.fetchMs : Math.max(this.settings.fetchMs, this.settings.idleFetchMs ?? IDLE_FETCH_MS);
  }
  touch() {
    this.dirty = true;
    // Offline or signed out, edits wait for the backoff timer instead of starting cycles that fail the same way; while a
    // pause holds, the pause check picks them up.
    if (this.stopped || ["offline", "auth", "unsupported", "error", "paused"].includes(this.state.state)) return;
    const now = this.clock.now();
    if (!this.touchTimer) this.firstTouch = now;
    this.clock.clearTimeout(this.touchTimer);
    const delay = Math.max(0, Math.min(DEBOUNCE, this.firstTouch + MAX_WAIT - now));
    this.touchTimer = this.clock.setTimeout(() => { this.touchTimer = null; void this.sync("change"); }, delay);
  }
  // reason "hot": a fast timer cycle while the note in front is busy; it only fetches and integrates (and pushes what is
  // already committed). Commits keep the edit debounce, so typing in a hot note is not committed every 3 s.
  // Edits that arrive during a cycle (often the cycle's own pull reaching the files, or a plugin's follow-up write) wait for
  // the normal debounce after it instead of starting a second cycle at once, so rapid saves become one commit.
  sync(reason = "manual") {
    if (this.running) {
      if (reason === "change") this.changedDuring = true;
      else { this.again = true; if (reason !== "hot") this.againFull = true; if (FORCED.has(reason)) this.againForced = reason; }
      return this.running;
    }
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
        delay = this.idleDelay();
        if (delay === this.settings.fetchMs && delay > HOT_MS) {
          try { if (this.hooks.hot?.()) { delay = HOT_MS; nextReason = "hot"; } } catch { /* The normal interval stays. */ }
        }
      }
      this.schedule(delay, nextReason);
      if (this.changedDuring) { this.changedDuring = false; this.touch(); }
      return this.status();
    })();
    return this.running;
  }

  // The vault lock: a promise chain on globalThis keyed by the vault folder. Every cycle, pause and lock removal runs
  // inside it, so two engines (a reload, a settings change, a second instance) never touch the repository at once.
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

  // Paths inside .git are OS paths; vault paths are always "/".
  gitFile(name) { return nodePath.join(this.gitDir, name); }
  workFile(path) { return nodePath.join(this.root, ...path.split("/")); }
  async exists(file) { try { await this.fs.stat(file); return true; } catch { return false; } }
  async pausedUntil() {
    if (!this.gitDir) return null;
    let raw;
    try { raw = await this.fs.readFile(this.gitFile(PAUSE), "utf8"); } catch { return null; }
    let until = 0, by = "";
    try { const value = JSON.parse(raw || "{}"); until = Number(value.until) || 0; by = String(value.by || ""); } catch { /* An empty or hand-written file pauses without end. */ }
    if (until && until <= this.clock.now()) { await this.fs.unlink(this.gitFile(PAUSE)).catch(() => {}); return null; }
    return { until, by };
  }
  // Resolves once no cycle runs any more: a cycle in progress stops at its next step boundary (it never stops halfway
  // through a merge or push), so an agent that awaited pause() has the repository to itself.
  async pause(ms = 0, by = "") {
    await this.locate();
    const until = ms > 0 ? this.clock.now() + ms : 0;
    await this.fs.writeFile(this.gitFile(PAUSE), JSON.stringify({ until, by, at: this.clock.now() }) + "\n");
    if (this.busy()) this.set({ state: "busy", message: "Finishing the current step before pausing" });
    await this.idle();
    this.set({ state: "paused", paused: { until, by }, message: "Paused" });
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
  // Orbit Sync needs `git merge-tree --write-tree` (Git 2.38): merges never touch the working tree before they are done.
  async checkGit() {
    if (this.gitVersion === undefined) this.gitVersion = (await this.git.trimmed(["version"])).replace(/^git version\s*/, "");
    return { version: this.gitVersion, supported: versionAtLeast(this.gitVersion, MIN_GIT) };
  }
  // A lock older than ten minutes is left over from a killed Git; it is removed only when a person asks.
  async removeStaleLock() {
    return this.exclusive(async () => {
      await this.locate();
      const file = this.gitFile("index.lock");
      let stat;
      try { stat = await this.fs.stat(file); } catch { this.set({ staleLock: false }); return false; }
      if (this.clock.now() - stat.mtimeMs < STALE_LOCK) throw new Error("The Git lock is recent; another Git process may still be running.");
      await this.fs.unlink(file);
      this.set({ staleLock: false });
      return true;
    }).finally(() => { void this.sync("lock removed"); });
  }

  // One cycle under the vault lock; returns the delay until the next one.
  cycle(reason) { return this.exclusive(() => this.cycleLocked(reason)); }
  // Runs one phase of a cycle: its name goes with an error, its time into the summary, a slow one into the diagnostics.
  async step(name, work) {
    const before = this.phase, started = this.clock.now();
    this.phase = name;
    try { return await work(); }
    catch (error) { if (error && typeof error === "object" && !error.phase) { try { error.phase = name; } catch { /* Frozen errors keep no phase. */ } } throw error; }
    finally {
      const ms = this.clock.now() - started, entry = this.stats.phases[name] || (this.stats.phases[name] = { n: 0, total: 0, max: 0 });
      entry.n += 1; entry.total += ms; entry.max = Math.max(entry.max, ms);
      if (ms >= (SLOW[name] ?? Infinity)) { try { this.log?.perf?.(`sync.${name}`, ms); } catch { /* Diagnostics never stop a cycle. */ } }
      this.phase = before;
    }
  }
  async cycleLocked(reason) {
    const started = this.clock.now(), gitBefore = this.stats.git;
    this.stats.cycles += 1;
    try {
      const repo = await this.preflight();
      if (!repo) return this.state.state === "paused" ? this.pauseDelay() : this.state.state === "waiting" ? 2000 : ERROR_RETRY;
      this.set({ state: "syncing", reason });
      // A cycle with nothing to commit does not save editors or ask Git for its status: no vault event since the last clean
      // check, no request, and the safety-net interval not yet over.
      const full = reason !== "hot" && (this.dirty || FORCED.has(reason) || this.clock.now() - this.lastFull >= FULL_CHECK_MS);
      if (full) {
        await this.hooks.saveEditors?.();
        await this.onBranch(repo);
        await this.step("commit", () => this.commitLocal(repo, { flush: MANUAL.has(reason) }));
      } else if (reason !== "hot") this.stats.statusSkipped += 1;
      let pushes = 0, dirty = 0, counts = null, pushed = false;
      for (;;) {
        await this.checkPause();
        await this.step("fetch", () => this.fetch(repo));
        counts = await this.counts(repo);
        let { ahead, behind } = counts;
        if (behind) {
          try { await this.step("integrate", () => this.integrate(repo, ahead)); }
          catch (error) {
            // Text typed after the commit blocks the fast-forward: commit it too and try again.
            // Files this device does not commit (held settings, skipped files) are set aside first, so they cannot block
            // every later pull.
            if (classify(error.stderr || error.message) === "dirty" && dirty++ < 3) {
              await this.setAside(error.stderr || error.message);
              await this.hooks.saveEditors?.(); await this.onBranch(repo); await this.step("commit", () => this.commitLocal(repo, { flush: true })); continue;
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
          this.stats.pushes += 1; pushed = true; break;
        }
        catch (error) {
          // Another member pushed first (or GitHub's ref lock raced): fetch, integrate and push again, never force.
          if (classify(`${error.stderr || error.message}\n${error.stdout || ""}`) === "rejected" && ++pushes < PUSH_TRIES) { await this.sleep(300 + Math.floor(this.clock.random() * 1200)); continue; }
          throw error;
        }
      }
      if (pushed) counts = await this.counts(repo);
      if (reason !== "hot") await this.sortPrivateStep(reason, repo);
      this.failures = 0; this.lastFailure = "";
      this.set({ state: "synced", message: "", detail: "", at: this.clock.now(), ...counts });
      return this.settings.fetchMs;
    } catch (error) {
      return this.fail(error);
    } finally {
      const ms = this.clock.now() - started;
      if (ms >= SLOW.cycle) { try { this.log?.perf?.("sync.cycle", ms, { reason, git: this.stats.git - gitBefore, state: this.state.state }); } catch { /* Diagnostics only. */ } }
      this.summary(false);
    }
  }
  // While paused: the pause file is checked again at its end, and at least every minute (an agent may remove it).
  pauseDelay() {
    const until = Number(this.state.paused?.until) || 0;
    return until ? Math.max(1000, Math.min(PAUSE_POLL_MS, until - this.clock.now())) : PAUSE_POLL_MS;
  }
  // The counters since the last summary go to the diagnostics every SUMMARY_MS (and when the engine stops).
  summary(final) {
    if (!this.log || (!final && this.clock.now() - this.stats.since < SUMMARY_MS) || !this.stats.cycles) return;
    const minutes = Math.max(1, (this.clock.now() - this.stats.since) / 60000), stats = this.stats, phases = {};
    for (const [name, entry] of Object.entries(stats.phases)) phases[name] = { n: entry.n, avg: Math.round(entry.total / Math.max(1, entry.n)), max: Math.round(entry.max) };
    try {
      this.log.info?.("sync.summary", { minutes: Math.round(minutes), cycles: stats.cycles, git: stats.git, gitPerMinute: Math.round(stats.git / minutes * 10) / 10,
        commits: stats.commits, files: stats.files, lazyDeferred: stats.lazyDeferred, statusSkipped: stats.statusSkipped, fetches: stats.fetches, pulls: stats.pulls,
        merges: stats.merges, pushes: stats.pushes, conflicts: stats.conflicts, kept: stats.kept, errors: stats.errors, phases }, { keep: true });
    } catch { /* Diagnostics only. */ }
    this.resetStats();
  }
  async fail(error) {
    if (error instanceof SyncStop) {
      this.set({ state: error.state, message: error.message, detail: error.detail });
      if (error.state !== "paused") this.record("sync.stopped", { state: error.state, message: error.message, phase: this.phase });
      return error.state === "paused" ? this.pauseDelay() : ERROR_RETRY;
    }
    const kind = error?.code === "ENOENT" ? "unavailable" : classify(error?.stderr || error?.message);
    const detail = String(error?.message || error).slice(0, 2000);
    this.stats.errors += 1;
    this.record("sync.error", { kind: kind || "error", phase: error?.phase || this.phase || "cycle", exit: error?.code ?? null, args: Array.isArray(error?.args) ? error.args.slice(0, 3).join(" ") : "" }, error);
    let ahead = this.state.ahead;
    try { if (this.repo) ahead = (await this.counts(this.repo)).ahead; } catch { /* Counts are best effort while failing. */ }
    if (kind === "offline") {
      const delay = BACKOFF[Math.min(this.failures++, BACKOFF.length - 1)];
      this.set({ state: "offline", message: "Offline", detail, ahead });
      return delay;
    }
    if (kind === "auth") { this.set({ state: "auth", message: "Sign in to GitHub again", detail, ahead }); return AUTH_RETRY; }
    if (kind === "unavailable") { this.set({ state: "unavailable", message: "Git unavailable", detail }); return AUTH_RETRY; }
    if (kind === "locked") { this.set({ state: "waiting", message: "Waiting for another Git process", detail }); return 2000; }
    this.set({ state: "error", message: "Sync failed", detail, ahead });
    return ERROR_RETRY;
  }
  // One diagnostics record per distinct failure (a device offline for an hour writes one line, not one per retry).
  record(event, data, error = null) {
    if (!this.log) return;
    const key = `${event}:${data?.kind || data?.state || ""}:${data?.phase || ""}:${String(error?.message || data?.message || "").slice(0, 120)}`;
    if (key === this.lastFailure) return;
    this.lastFailure = key;
    try {
      const roots = [[this.root, "<vault>"], [this.gitDir, "<git>"], [homeDir(), "~"]], scrub = value => scrubText(value, roots);
      if (error) this.log.error?.(event, { name: String(error?.name || "Error"), message: scrub(error?.message || error), code: error?.code ?? undefined }, { ...data, args: scrub(data?.args || ""), stderr: scrub(error?.stderr || "").slice(0, 300) });
      else this.log.warn?.(event, { ...data, message: data?.message === undefined ? undefined : scrub(data.message) });
    } catch { /* Diagnostics only. */ }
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
    for (let wait = 0; ; wait++) {
      let stat = null;
      try { stat = await this.fs.stat(this.gitFile("index.lock")); } catch { break; }
      if (this.clock.now() - stat.mtimeMs >= STALE_LOCK) { this.set({ state: "blocked", message: "A stale Git lock (index.lock) stops sync", detail: this.gitFile("index.lock"), staleLock: true }); return null; }
      if (wait >= 5) { this.set({ state: "waiting", message: "Waiting for another Git process", detail: "" }); return null; }
      await this.sleep(1000);
    }
    if (this.state.staleLock) this.set({ staleLock: false });
    await this.cleanIndexes();
    if (await this.exists(this.gitFile("MERGE_HEAD"))) { this.set({ state: "blocked", message: "A merge is in progress outside Orbit Sync. Finish or abort it, then sync again.", detail: "" }); return null; }
    const branch = await this.currentBranch();
    if (!branch) { this.set({ state: "blocked", message: "No branch is checked out", detail: "" }); return null; }
    // This device syncs one branch (saved at the first takeover); any other checked-out branch is left alone.
    if (this.settings.branch && branch !== this.settings.branch) {
      this.set({ state: "blocked", message: "Another branch is checked out. Orbit Sync syncs only its own branch on this device; switch back to sync.", detail: `${this.settings.branch} → ${branch}`, branch });
      return null;
    }
    const { remote, merge } = await this.upstreamOf(branch);
    if (!remote || remote === "." || !merge.startsWith("refs/heads/")) { this.set({ state: "blocked", message: "The branch has no upstream branch", detail: branch }); return null; }
    const remoteBranch = merge.slice("refs/heads/".length), tracking = `refs/remotes/${remote}/${remoteBranch}`;
    const repo = this.repo = { branch, remote, remoteBranch, tracking };
    this.set({ branch, upstream: `${remote}/${remoteBranch}` });
    return repo;
  }
  // The checked-out branch from .git/HEAD (no Git process; a symbolic HEAD file holds `ref: refs/heads/<branch>`), with
  // `git symbolic-ref` when the file cannot be read. "" when HEAD is detached.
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
  // The branch's upstream from Git's configuration, read again only when the configuration file changed (its time and
  // size) or the branch did.
  async upstreamOf(branch) {
    let stamp = "";
    try { const stat = await this.fs.stat(await this.configFile()); stamp = `${stat.mtimeMs}:${stat.size}`; } catch { stamp = ""; }
    const cached = this.upstreamCache;
    if (stamp && cached && cached.branch === branch && cached.stamp === stamp) return cached;
    const value = async key => (await this.git.run(["config", "--get", key], { ok: [0, 1] })).stdout.toString("utf8").trim();
    const result = { branch, stamp, remote: await value(`branch.${branch}.remote`), merge: await value(`branch.${branch}.merge`) };
    this.upstreamCache = stamp ? result : null;
    return result;
  }
  // The repository's config file: <git dir>/config, or the common directory's in a linked worktree.
  async configFile() {
    if (this.configPath) return this.configPath;
    let dir = this.gitDir;
    try { const common = (await this.fs.readFile(this.gitFile("commondir"), "utf8")).trim(); if (common) dir = nodePath.resolve(this.gitDir, common); } catch { /* Not a linked worktree. */ }
    this.configPath = nodePath.join(dir, "config");
    return this.configPath;
  }
  // An agent or a person may check out another branch mid-cycle; nothing is committed, merged or pushed on it.
  async onBranch(repo) {
    const branch = await this.currentBranch();
    if (branch !== repo.branch) throw new SyncStop("blocked", "The checked-out branch changed during sync", `${repo.branch} → ${branch || "HEAD"}`);
  }
  // Leftover merge indexes from a crash; only old ones, so another window's merge in progress is never touched.
  async cleanIndexes() {
    if (this.cleaned) return;
    this.cleaned = true;
    let names = [];
    try { names = (await this.fs.readdir(this.gitDir)).filter(name => name.startsWith(INDEX)); } catch { return; }
    for (const name of names) {
      try { const stat = await this.fs.stat(this.gitFile(name)); if (this.clock.now() - stat.mtimeMs > STALE_LOCK) await this.fs.unlink(this.gitFile(name)); } catch { /* Gone already. */ }
    }
  }
  // Commits made outside Orbit Sync (agents, the terminal, Obsidian Git's views) can add names Windows devices cannot
  // check out; they are never pushed.
  async checkOutgoing(repo) {
    if ((await this.git.run(["rev-parse", "--verify", "-q", repo.tracking], { ok: [0, 1] })).code !== 0) return;
    const added = await this.git.fields(["diff", "--name-only", "--no-renames", "--diff-filter=A", "-z", repo.tracking, "HEAD"]);
    const bad = added.filter(path => invalidName(path));
    if (bad.length) throw new SyncStop("blocked", "A commit to push has a file name that Windows cannot use. Rename the file, then sync again.", bad.slice(0, 20).join("\n"));
  }
  async localLogin() {
    const value = async key => (await this.git.run(["config", "--get", key], { ok: [0, 1] })).stdout.toString("utf8").trim();
    return loginOf(await value("user.email"), await value("user.name"), (await this.hooks.members?.()) || []);
  }
  // A held or skipped file that the pull changes: the local version is kept as a conflict copy next to it, then the
  // file returns to the committed version so the pull can proceed. Nothing of the member's is lost.
  // hooks.keepsLocal(path) === true: the hook's owner already keeps this device's version elsewhere (a member's
  // appearance overrides) and writes it again after the pull, so a tracked path only returns to HEAD, without a copy.
  async setAside(message) {
    const paths = overwrittenPaths(message).filter(path => this.held.has(path));
    if (!paths.length) return [];
    const inHead = new Set(await this.git.fields(["ls-tree", "-r", "-z", "--name-only", "HEAD", "--", ...paths], { ok: [0, 128] }));
    const login = await this.localLogin(), now = new Date(this.clock.now()), moved = [];
    for (const path of paths) {
      let kept = false;
      if (inHead.has(path) && this.hooks.keepsLocal) { try { kept = (await this.hooks.keepsLocal(path)) === true; } catch { kept = false; } }
      if (kept) { await this.git.run(["checkout", "HEAD", "--", path]); this.held.delete(path); continue; }
      const copy = copyPath(path, login, now);
      try { await this.fs.copyFile(this.workFile(path), this.workFile(copy)); } catch { continue; }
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
  // Ahead and behind: one `for-each-ref` for both tips, and `rev-list` only when either tip moved since the last count.
  async counts(repo) {
    const local = `refs/heads/${repo.branch}`;
    const rows = (await this.git.text(["for-each-ref", "--format=%(objectname) %(refname)", local, repo.tracking])).split("\n").filter(Boolean);
    const tip = name => rows.map(row => row.split(" ")).find(([, ref]) => ref === name)?.[0] || "";
    const head = tip(local), remote = tip(repo.tracking), key = `${head}..${remote}`;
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
    await this.git.run(["fetch", "--no-tags", "--quiet", repo.remote, `+refs/heads/${repo.remoteBranch}:${repo.tracking}`], { timeout: 120000 });
  }

  // flush: commit waiting store-state changes now (a request, or a pull that their files block).
  async commitLocal(repo = null, { flush = false } = {}) {
    // Cleared before Git looks, so an event during the status marks the next cycle again.
    this.dirty = false; this.lastFull = this.clock.now();
    await this.settleHeldDeletes();
    const entries = parseStatus(await this.git.text(["status", "--porcelain=v1", "-z", "--untracked-files=all"]));
    if (!entries.length) { if (this.state.skipped.length) this.set({ skipped: [] }); this.lazySince = 0; return 0; }
    // Tracked means in HEAD: anything only staged (agents' `git add`, Obsidian Git's views) passes the same checks.
    const tracked = new Set(await this.git.fields(["ls-tree", "-r", "-z", "--name-only", "HEAD"], { ok: [0, 128] })), lower = new Map();
    const dotFolders = new Set();
    for (const path of tracked) { lower.set(path.toLowerCase(), path); const slash = path.indexOf("/"); if (slash > 0 && path[0] === ".") dotFolders.add(path.slice(0, slash)); }
    // Folder spellings Git already has (lowercase prefix → spelling): a new file is staged under them, so a folder renamed
    // only in case (attachments/ → Attachments/) never becomes two folders in Git on a device whose disk kept the old name.
    let folders = null;
    const folderMap = () => {
      if (folders) return folders;
      folders = new Map();
      for (const path of tracked) { const parts = path.split("/"); for (let index = 1; index < parts.length; index++) { const prefix = parts.slice(0, index).join("/"), key = prefix.toLowerCase(); if (!folders.has(key)) folders.set(key, prefix); } }
      return folders;
    };
    // Tracked paths that leave the index in this commit (staged deletions and the sources of staged renames).
    const leaving = new Set();
    for (const entry of entries) { if (entry.from) leaving.add(entry.from); if (entry.x === "D") leaving.add(entry.path); }
    // Of those, the ones whose name comes back in another letter case in this commit: removed by force at staging.
    const caseVariant = new Set(), lowerNew = new Set(entries.filter(entry => entry.x !== "D").map(entry => entry.path.toLowerCase()));
    for (const path of leaving) if (lowerNew.has(path.toLowerCase()) && !entries.some(entry => entry.path === path && entry.x !== "D")) caseVariant.add(path);
    // A case-only folder rename staged on purpose (git mv: every tracked file under the old spelling leaves the index in
    // this commit) sets the folder's spelling for every added path of this cycle, untracked ones included.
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
      if (UNMERGED.has(entry.x + entry.y)) continue;
      // A staged rename lists its source too; the source is gone, which update-index --remove records.
      const items = [{ path: entry.path, x: entry.x, y: entry.y }, ...(entry.from ? [{ path: entry.from, x: "D", y: " ", source: true }] : [])];
      for (const item of items) {
        // The source of a rename whose new name is not synced stays as it is in this commit.
        if (item.source && skipped.some(other => other.path === entry.path)) { skipped.push({ path: item.path, reason: "renamed to a name that is not synced" }); continue; }
        let path = item.path;
        if (path.endsWith("/") || candidates.has(path)) continue;
        const added = !tracked.has(path) && item.x !== "D", deleted = item.y === "D" || (item.x === "D" && item.y === " ");
        let reason = added ? invalidName(path) || unsharedName(path, dotFolders) : "";
        if (!reason && added && path.includes("/")) {
          const spelled = this.spellFolders(path, folderMap());
          if (spelled !== path) {
            // Only when both spellings name the same file (a case-insensitive disk); otherwise it is a second folder.
            let same = false;
            try { const [a, b] = [await this.fs.stat(this.workFile(path)), await this.fs.stat(this.workFile(spelled))]; same = a.ino === b.ino && a.dev === b.dev; } catch { same = false; }
            if (same && !candidates.has(spelled)) {
              // An entry staged under the other spelling leaves the index first; if it cannot, the path waits a cycle so
              // both spellings never reach a commit.
              let unstaged = true;
              if (item.x !== "?") { try { await this.git.run(["rm", "--cached", "-q", "--ignore-unmatch", "--", path]); } catch { unstaged = false; } }
              // The staged destination was spelled back to its source: it is no longer a deletion to force.
              if (unstaged) { path = spelled; caseVariant.delete(spelled); } else reason = "could not be staged under the folder's spelling; tried again at the next sync";
            } else reason = "folder name differs from an existing folder only in letter case";
          }
          if (!reason) { const parts = path.split("/"); for (let index = 1; index < parts.length; index++) { const prefix = parts.slice(0, index).join("/"); if (!folders.has(prefix.toLowerCase())) folders.set(prefix.toLowerCase(), prefix); } }
        }
        if (!reason && added) {
          const other = lower.get(path.toLowerCase());
          // The other spelling leaving the index in the same commit is a deliberate case-only rename.
          if (other && other !== path && !leaving.has(other)) reason = "name differs from another file only in letter case";
          else lower.set(path.toLowerCase(), path);
        }
        if (!reason && !deleted) {
          try { if ((await this.fs.stat(this.workFile(path))).size > this.settings.maxBytes) reason = "larger than 50 MB"; } catch { /* Gone since status: recorded as removed. */ }
        }
        if (reason) skipped.push({ path, reason });
        else candidates.set(path, { path, x: item.x, y: item.y, status: item.x + item.y, untracked: item.x === "?" });
      }
    }
    // Protected paths on a member's device (protection.js): kept aside and restored, or held in place.
    let guard = null;
    try { guard = this.hooks.protection ? await this.hooks.protection() : null; } catch { guard = null; }
    if (guard?.rules && candidates.size) {
      const held = await this.step("protect", () => this.protect(candidates, tracked, guard));
      skipped.push(...held);
    }
    this.set({ skipped });
    const list = [...candidates.values()];
    const filtered = this.hooks.filterCommit ? await this.hooks.filterCommit(list) : { stage: list.map(item => item.path), revert: [] };
    const named = items => (items || []).map(item => (typeof item === "string" ? item : item?.path)).filter(path => candidates.has(path));
    const reverting = named(filtered?.revert), revert = reverting.filter(path => tracked.has(path)), unstage = reverting.filter(path => !tracked.has(path));
    if (revert.length) { await this.git.chunked(["checkout", "HEAD"], revert); await this.hooks.afterRevert?.(revert); }
    // A reverted path that HEAD does not have leaves the index and stays on disk.
    if (unstage.length) await this.git.chunked(["rm", "--cached", "-q", "--ignore-unmatch"], unstage);
    let stage = named(filtered?.stage).filter(path => !reverting.includes(path));
    // Only store-state files changed: they wait (LAZY_MS at most) for a change worth a commit of its own.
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
    // Held and skipped paths that were staged by hand go back to HEAD in the index, so the commit carries only what the
    // checks allowed.
    this.held = new Set([...skipped.map(item => item.path), ...list.map(item => item.path).filter(path => !stage.includes(path) && !reverting.includes(path) && !deferred.has(path))]);
    if (this.held.size) await this.git.chunked(["reset", "-q"], [...this.held]);
    // update-index adds what exists and removes what is gone (deleted, renamed away, vanished since status) without the
    // pathspec errors `git add` gives for paths that exist nowhere.
    // Deletions staged in the index (git rm, the source of git mv) are removed even when a case variant of the name still
    // exists on a case-insensitive disk; update-index --remove would add that file back under the old spelling.
    const forced = stage.filter(path => caseVariant.has(path)), plain = stage.filter(path => !caseVariant.has(path));
    if (forced.length) await this.git.run(["update-index", "--force-remove", "-z", "--stdin"], { input: Buffer.from(forced.map(path => `${path}\0`).join(""), "utf8") });
    if (plain.length) await this.git.run(["update-index", "--add", "--remove", "-z", "--stdin"], { input: Buffer.from(plain.map(path => `${path}\0`).join(""), "utf8") });
    const staged = await this.git.fields(["diff", "--cached", "--name-only", "-z"]);
    if (!staged.length) return 0;
    // Editing-session trailers (orbit-collab-core/editing.js) go in a second paragraph; the title keeps its format. A
    // failing hook never stops the commit.
    let trailer = "";
    try { trailer = String((await this.hooks.commitTrailer?.(staged)) || "").trim(); } catch { trailer = ""; }
    const message = ["-m", commitTitle(new Date(this.clock.now()), staged.length), ...(trailer ? ["-m", trailer] : [])];
    // ORBIT_SYNC_COMMIT tells Orbit Sync's own pre-commit hook (protection.json gitHook) that the checks above ran.
    const result = await this.git.run(["commit", "-q", ...message], { ok: [0, 1], env: { ORBIT_SYNC_COMMIT: "1" } });
    if (result.code === 1) {
      const output = `${result.stdout.toString("utf8")}\n${result.stderr}`.trim();
      if (/nothing to commit|nothing added to commit|no changes added to commit/i.test(output)) return 0;
      throw new SyncStop("error", "A Git hook stopped the commit", output.slice(0, 2000));
    }
    try { this.hooks.afterCommit?.(staged); } catch { /* Bookkeeping only. */ }
    this.stats.commits += 1; this.stats.files += staged.length;
    return staged.length;
  }

  // Applies the protection rules to this commit's candidates on a member's device and removes what it handled from them.
  // Changed or deleted files inside a protected path: the member's version goes to .git/orbit-sync/kept/<UTC time>/<path>
  // (never deleted automatically) and the team's version comes back from HEAD. New files there move to the same place. A
  // top-level folder that is gone (deleted or renamed) comes back from HEAD; a copy that a rename left inside another folder
  // moves aside as well. New top-level files and folders stay where they are, uncommitted. A move whose destination is
  // refused is refused as a whole: the source (found by content) comes back from HEAD; when no source matches, every
  // deletion of the cycle is held. guard.hold (the role is not known yet): protected changes are only held, nothing is
  // restored. Returns the held paths as skipped entries. Nothing is restored unless its version was kept first, and a
  // restore that fails holds the path instead of stopping the cycle.
  async protect(candidates, tracked, guard) {
    const rules = guard.rules, restore = [], aside = [], held = [];
    const lower = value => value.toLowerCase(), headTops = new Set([...tracked].map(path => lower(topOf(path))));
    const gone = new Map();
    const topGone = async top => { const key = lower(top); if (!gone.has(key)) gone.set(key, !(await this.exists(this.workFile(top)))); return gone.get(key); };
    const deletedOf = item => item.y === "D" || (item.x === "D" && item.y === " ");
    this.loopHeld ||= new Map(); this.reportedTop ||= new Set();
    const holdReason = guard.reason || "managed by the maintainers";
    // A looping path stays held until HEAD's version of it changes (or the session ends).
    const loopPaths = [...candidates.keys()].filter(path => this.loopHeld.has(path));
    if (loopPaths.length) {
      const blobs = await this.headBlobs(loopPaths);
      for (const path of loopPaths) {
        const now = blobs.get(path) || "", stored = this.loopHeld.get(path);
        if (stored === null) this.loopHeld.set(path, now);
        else if (stored !== now) { this.loopHeld.delete(path); this.restores?.delete(path); }
      }
    }
    for (const item of candidates.values()) {
      const path = item.path, inHead = tracked.has(path), deleted = deletedOf(item);
      if (isProtected(path, rules)) {
        if (guard.hold || this.loopHeld.has(path)) held.push({ path, reason: guard.hold ? holdReason : "managed by the maintainers; it keeps changing on this device, so it stays uncommitted" });
        else if (inHead) restore.push({ path, deleted });
        else aside.push(path);
        continue;
      }
      if (!rules.topLevel) continue;
      const top = topOf(path);
      if (!inHead && !headTops.has(lower(top))) held.push({ path, reason: "new top-level entry; only the maintainers add these", top: true });
      else if (inHead && deleted && path.includes("/") && await topGone(top)) {
        if (guard.hold) held.push({ path, reason: holdReason }); else restore.push({ path, deleted: true, folder: top });
      }
    }
    // A folder renamed into another folder leaves a copy whose path ends with a restored path: it moves aside too.
    const restoredDeleted = restore.filter(item => item.deleted).map(item => lower(item.path));
    if (restoredDeleted.length) {
      const handled = new Set([...aside, ...held.map(item => item.path)]);
      for (const item of candidates.values()) {
        if (handled.has(item.path) || tracked.has(item.path) || !item.path.includes("/")) continue;
        const path = lower(item.path);
        if (restoredDeleted.some(old => path.endsWith(`/${old}`))) aside.push(item.path);
      }
    }
    // A refused destination is a refused move: its source comes back from HEAD, so the team never loses the note. Only
    // destinations refused for the first time in this cycle pair (a top-level entry reported in an earlier cycle never
    // does); each pairs with a deleted tracked path of the same cycle by content, else by file name. Every other deletion
    // is committed as usual; nothing is held for later.
    const fresh = [...aside, ...held.filter(item => item.top && !this.reportedTop.has(item.path)).map(item => item.path)].filter(path => { const item = candidates.get(path); return item && !deletedOf(item); });
    const settled = new Set([...restore.map(item => item.path), ...held.map(item => item.path), ...aside]);
    const sources = [...candidates.values()].filter(item => tracked.has(item.path) && deletedOf(item) && !settled.has(item.path)).map(item => item.path);
    if (fresh.length && sources.length && !guard.hold) {
      const hashes = await this.hashFiles(fresh), blobs = await this.headBlobs(sources), bySha = new Map(), byName = new Map();
      const nameOf = path => path.split("/").pop();
      for (const path of sources) {
        const sha = blobs.get(path); if (sha) bySha.set(sha, [...(bySha.get(sha) || []), path]);
        byName.set(nameOf(path), [...(byName.get(nameOf(path)) || []), path]);
      }
      const take = list => { while (list?.length) { const path = list.shift(); if (!settled.has(path)) return path; } return ""; };
      const pairs = [];
      for (const path of fresh) { const source = take(bySha.get(hashes.get(path) || "")); if (source) { settled.add(source); pairs.push(source); } else pairs.push(null); }
      for (const source of pairs) if (source) restore.push({ path: source, deleted: true });
      // Without a content match every deleted source with that file name comes back: restoring one too many is harmless,
      // committing the wrong one loses a note.
      fresh.forEach((path, index) => {
        if (pairs[index]) return;
        for (const source of byName.get(nameOf(path)) || []) if (!settled.has(source)) { settled.add(source); restore.push({ path: source, deleted: true }); }
      });
    }
    const now = this.clock.now(), folder = keptFolder(now);
    if (!restore.length && !aside.length && !held.length) return [];
    const keptRoot = this.gitFile(folder.split("/").join(nodePath.sep));
    const target = path => nodePath.join(keptRoot, ...path.split("/"));
    const kept = [], moved = [], failed = new Map(), copied = new Map(), keptIn = new Map();
    // A kept copy identical to the previous kept copy of that path is not written again; the report names the folder that
    // holds it. Each file is looked at (time and size) before it is hashed and again right before its own checkout.
    this.keptHash ||= new Map();
    // Every path about to be restored, deleted ones too: on a case-insensitive disk a "deleted" path can still find the
    // member's file under another spelling (a staged case-only rename), and the checkout would overwrite it.
    const changedPaths = restore.map(item => item.path), restoredInodes = new Set();
    for (const path of changedPaths) {
      try { const stat = await this.fs.stat(this.workFile(path)); if (!stat.isFile()) continue; copied.set(path, { mtimeMs: stat.mtimeMs, size: stat.size }); if (stat.ino) restoredInodes.add(`${stat.dev}:${stat.ino}`); }
      catch { /* Gone: the checkout brings it back. */ }
    }
    const hashes = copied.size ? await this.hashFiles([...copied.keys()]) : new Map();
    for (const path of [...copied.keys()]) {
      try {
        const sha = hashes.get(path) || "", previous = this.keptHash.get(path);
        if (sha && previous?.sha === sha) keptIn.set(path, previous.folder);
        else {
          await this.fs.mkdir(nodePath.dirname(target(path)), { recursive: true }); await this.fs.copyFile(this.workFile(path), target(path));
          keptIn.set(path, `.git/${folder}`);
          if (sha) this.keptHash.set(path, { sha, folder: `.git/${folder}` });
        }
        kept.push(path);
      } catch (error) { copied.delete(path); if (error?.code !== "ENOENT") failed.set(path, "managed by the maintainers; could not be kept aside"); }
    }
    // File systems without inode numbers (ino 0) never match, so nothing is mistaken for a restored file.
    const sameAsRestored = new Set();
    for (const path of aside) { const stat = await this.fs.stat(this.workFile(path)).catch(() => null); if (stat?.ino && restoredInodes.has(`${stat.dev}:${stat.ino}`)) sameAsRestored.add(path); }
    const wanted = restore.map(item => item.path).filter(path => !failed.has(path));
    for (const path of [...wanted, ...aside]) this.noteRestore(path, now);
    const restoring = [];
    for (const path of wanted) {
      // Changed since it was looked at: nothing unkept is overwritten; the path waits for the next cycle.
      const before = copied.get(path);
      if (before) {
        let changed = false;
        try { const stat = await this.fs.stat(this.workFile(path)); changed = stat.mtimeMs !== before.mtimeMs || stat.size !== before.size; } catch { changed = false; }
        if (changed) { failed.set(path, "managed by the maintainers; changed while it was kept aside"); continue; }
      }
      try { await this.git.run(["checkout", "HEAD", "--", path]); restoring.push(path); }
      catch { failed.set(path, "managed by the maintainers; could not be restored (locked or read-only)"); }
    }
    for (const path of aside) {
      try {
        // The same file as a restored path (another spelling of it, found before the checkout): its version is kept
        // already and the checkout put the team's text there; moving it would move the team's file.
        if (sameAsRestored.has(path)) continue;
        await this.fs.mkdir(nodePath.dirname(target(path)), { recursive: true });
        try { await this.fs.rename(this.workFile(path), target(path)); }
        catch { await this.fs.copyFile(this.workFile(path), target(path)); await this.fs.unlink(this.workFile(path)); }
        moved.push(path); keptIn.set(path, `.git/${folder}`);
        await this.removeEmptyParents(path);
      } catch (error) { if (error?.code !== "ENOENT") failed.set(path, "managed by the maintainers; could not be kept aside"); }
    }
    // Every refused new path leaves the index, also one that was staged and then deleted.
    if (aside.length) { try { await this.git.chunked(["rm", "--cached", "-q", "--ignore-unmatch"], aside); } catch { for (const path of aside) failed.set(path, "managed by the maintainers; could not be kept aside"); } }
    for (const [path, reason] of failed) if (!held.some(item => item.path === path)) held.push({ path, reason });
    for (const path of [...restore.map(item => item.path), ...aside, ...held.map(item => item.path)]) candidates.delete(path);
    // New top-level entries stay and come up again every cycle: each is reported once per session.
    const top = held.filter(item => item.top).map(item => item.path), refusedCount = restoring.length + moved.length;
    const newTop = top.filter(path => !this.reportedTop.has(path));
    if (refusedCount || newTop.length) {
      // The folder that holds this batch's copies (an earlier one when every copy was identical to its last one).
      const folders = new Set([...restoring, ...moved].map(path => keptIn.get(path)).filter(Boolean));
      const reportFolder = folders.size === 1 ? [...folders][0] : folders.size ? `.git/${KEPT_DIR}` : `.git/${folder}`;
      const report = { at: now, folder: reportFolder, restored: restoring, kept, moved, topLevel: top, count: refusedCount + top.length };
      this.stats.kept += refusedCount;
      this.set({ kept: { at: now, folder: report.folder, count: report.count, paths: [...restoring, ...moved, ...top].slice(0, 20) } });
      try {
        if (refusedCount) this.log?.info?.("protect.kept", { count: refusedCount, restored: restoring.length, moved: moved.length, folder: report.folder, paths: [...restoring, ...moved].slice(0, 20) }, { keep: true });
        if (newTop.length) this.log?.info?.("protect.toplevel", { count: top.length, tops: [...new Set(top.map(topOf))].slice(0, 20) }, { keep: true });
      } catch { /* Diagnostics only. */ }
      try { this.hooks.onProtected?.(report); } catch { /* The notice is a courtesy; the files are already safe. */ }
      for (const path of top) this.reportedTop.add(path);
    }
    if (failed.size) { try { this.log?.warn?.("protect.failed", { count: failed.size, paths: [...failed.keys()].slice(0, 20) }); } catch { /* Diagnostics only. */ } }
    return held.map(({ path, reason }) => ({ path, reason }));
  }
  // `path` with each folder segment spelled as Git already spells that folder (the file name stays as it is).
  spellFolders(path, folders) {
    const parts = path.split("/"), name = parts.pop();
    let out = [];
    for (const part of parts) { const known = folders.get([...out, part].join("/").toLowerCase()); out = [...out, known ? known.split("/").pop() : part]; }
    return [...out, name].join("/");
  }
  // Builds before this fix held the deletions of a refused move in .git/orbit-sync/held-deletes.json. Once per engine:
  // every source HEAD still has and the disk lacks comes back from HEAD (nothing is ever deleted), then the file goes.
  async settleHeldDeletes() {
    if (this.heldSettled) return;
    this.heldSettled = true;
    let entries = [];
    try { await this.locate(); entries = JSON.parse(await this.fs.readFile(this.heldFile(), "utf8"))?.entries || []; } catch { return; }
    const paths = (Array.isArray(entries) ? entries : []).map(entry => entry?.path).filter(path => typeof path === "string" && path);
    const blobs = paths.length ? await this.headBlobs(paths).catch(() => new Map()) : new Map();
    for (const path of paths) {
      if (!blobs.has(path) || await this.exists(this.workFile(path))) continue;
      try { await this.git.run(["checkout", "HEAD", "--", path]); } catch { /* Stays as it is; the file goes anyway. */ }
    }
    await this.fs.unlink(this.heldFile()).catch(() => {});
  }
  heldFile() { return this.gitFile(nodePath.join("orbit-sync", "held-deletes.json")); }
  // HEAD's blob of each path: Map path → sha (absent when HEAD has none).
  async headBlobs(paths) {
    const out = new Map();
    for (let index = 0; index < paths.length; index += 200) {
      const text = await this.git.text(["ls-tree", "-z", "HEAD", "--", ...paths.slice(index, index + 200)], { ok: [0, 128] });
      for (const entry of text.split("\0")) { const match = /^\d+ blob ([0-9a-f]+)\t([\s\S]+)$/.exec(entry); if (match) out.set(match[2], match[1]); }
    }
    return out;
  }
  // The blob each working file would become (Git's filters applied): Map path → sha; unreadable files are left out.
  async hashFiles(paths) {
    const out = new Map(), list = paths.filter(path => !/[\r\n]/.test(path));
    if (!list.length) return out;
    try {
      const shas = (await this.git.text(["hash-object", "--stdin-paths"], { input: Buffer.from(list.map(path => `${path}\n`).join(""), "utf8") })).split("\n").filter(Boolean);
      if (shas.length === list.length) { list.forEach((path, index) => out.set(path, shas[index])); return out; }
    } catch { /* One unreadable file fails the batch: one by one below. */ }
    for (const path of list) { try { out.set(path, (await this.git.trimmed(["hash-object", "--", path])) || ""); } catch { /* Left out. */ } }
    return out;
  }
  // Convergence guard: a protected file that comes back changed again and again (a plugin or tool rewriting it) is held
  // from the third time in ten minutes on, until HEAD's version of it changes or the session ends.
  noteRestore(path, now) {
    this.restores ||= new Map(); this.loopHeld ||= new Map();
    const times = (this.restores.get(path) || []).filter(at => now - at < 600000);
    times.push(now); this.restores.set(path, times);
    if (times.length >= 3 && !this.loopHeld.has(path)) {
      this.loopHeld.set(path, null);
      try { this.log?.warn?.("protect.loop", { path, count: times.length }); } catch { /* Diagnostics only. */ }
    }
  }
  looping(path) { return Boolean(this.loopHeld?.has(path)); }
  // Removes the folders a move emptied, from the deepest up; a folder that still holds anything stops it.
  async removeEmptyParents(path) {
    const parts = path.split("/").slice(0, -1);
    while (parts.length) {
      try { await this.fs.rmdir(this.workFile(parts.join("/"))); } catch { return; }
      parts.pop();
    }
  }

  // ---- Ignored files into the private folder (private-sort.js) ----

  // Runs at the end of a cycle that synced, never a hot one, while protection.json names a private folder: at startup,
  // after a pull that deleted tracked paths, when the folder setting changes and on a manual sync. Files open in a tab
  // are tried again after PRIVATE_RETRY_MS; a run that failed waits longer each time (PRIVATE_RETRY_STEPS), and each kind
  // of failure reaches the diagnostics once per session. Never stops the cycle, except for a pause or a branch change.
  async sortPrivateStep(reason, repo = null) {
    let folder = "";
    try { folder = String((await this.hooks.privateFolder?.()) || ""); } catch { folder = ""; }
    if (!folder) { this.privateDue = false; this.privateSeen = ""; this.privateFailures = 0; return null; }
    const forced = reason === "manual";
    if (folder !== this.privateSeen) { this.privateDue = true; this.privateRetryAt = 0; this.privateFailures = 0; }
    if (!forced && (!this.privateDue || this.clock.now() < this.privateRetryAt)) return null;
    await this.checkPause();
    if (repo) await this.onBranch(repo);
    let result;
    try { result = await this.step("private", () => this.sortPrivate(folder)); }
    catch (error) {
      const code = String(error?.code || error?.name || "error").slice(0, 40);
      result = { at: this.clock.now(), folder, moved: 0, removed: 0, secrets: 0, waiting: 0, failed: 1, errors: { [code]: 1 } };
      this.set({ privateSort: { ...result, errors: undefined, error: code } });
    }
    this.privateSeen = folder;
    if (result.failed) {
      this.privateFailures += 1;
      this.privateDue = true;
      this.privateRetryAt = this.clock.now() + PRIVATE_RETRY_STEPS[Math.min(this.privateFailures, PRIVATE_RETRY_STEPS.length) - 1];
      // A file that waits only for its tab to close keeps the short retry, whatever the backoff of the failures.
      if (result.waiting) this.privateRetryAt = Math.min(this.privateRetryAt, this.clock.now() + PRIVATE_RETRY_MS);
      // These files are private: diagnostics get error codes and counts, never names.
      const signature = Object.keys(result.errors || {}).sort().join(",");
      if (!this.privateLogged.has(signature)) {
        this.privateLogged.add(signature);
        try { this.log?.warn?.("private.failed", { failed: result.failed, errors: result.errors || {}, moved: result.moved, removed: result.removed, retryMinutes: Math.round((this.privateRetryAt - this.clock.now()) / 60000) }); } catch { /* Diagnostics only. */ }
      }
    } else {
      this.privateFailures = 0;
      this.privateDue = Boolean(result.waiting);
      this.privateRetryAt = result.waiting ? this.clock.now() + PRIVATE_RETRY_MS : 0;
    }
    return result;
  }
  // Moves each member file that Git ignores outside the hidden top-level entries, Archive/ and the private folder to
  // <folder>/<its path> by a rename on the vault's volume (never overwriting: a taken name gets " (2)" and so on), only
  // where Git ignores the destination, then deletes the system files of each folder that holds nothing else and removes
  // it, up to the top level. Credentials, tool state, editor files, dependency trees, nested repositories, files on
  // another volume and open files stay. Moves and removals are listed in .git/orbit-sync/private-moves.jsonl on this
  // device only; status and the notice get counts. Returns the counts and the error codes.
  async sortPrivate(folder) {
    const started = this.clock.now();
    // The private folder must be a real folder (or not exist yet): a file, or a symbolic link, which Git's folder rule
    // does not ignore, stops the run before anything moves.
    try {
      const stat = await this.fs.lstat(this.workFile(folder));
      if (!stat.isDirectory()) throw Object.assign(new Error("not a folder"), { code: "PRIVATE_NOT_FOLDER" });
    } catch (error) { if (error?.code !== "ENOENT") throw error; }
    const rootDevice = (await this.fs.stat(this.root)).dev;
    const tops = topLevelNames(await this.fs.readdir(this.root), folder);
    const listed = tops.length ? await this.git.fields(["ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--", ...tops]) : [];
    const kinds = new Map();
    for (const path of new Set(listed)) {
      let kind = kindOf(path);
      if (kind === "secret" && /\.key$/i.test(path) && await this.keynoteFile(path)) kind = "move";
      kinds.set(path, kind);
    }
    let open = new Set();
    try { open = new Set(((await this.hooks.openPaths?.()) || []).map(pathKey)); } catch { open = new Set(); }
    const isOpen = path => { const key = pathKey(path); return open.has(key) || [...open].some(item => item.startsWith(`${key}/`)); };
    const moved = [], errors = {}, planned = new Set(), plan = [];
    let waiting = 0, failed = 0;
    const fail = error => { failed += 1; const code = String(error?.code || "error").slice(0, 40); errors[code] = (errors[code] || 0) + 1; };
    const taken = async candidate => planned.has(pathKey(candidate)) || this.lexists(candidate);
    for (const [path, kind] of kinds) {
      if (kind !== "move") continue;
      if (isOpen(path)) { waiting += 1; continue; }
      // A file on another volume (a share or a cloud drive mounted inside the vault) stays where it is: a move off that
      // volume would be a copy and a deletion there.
      let stat;
      try { stat = await this.fs.lstat(this.workFile(path)); } catch (error) { fail(error); continue; }
      if (stat.dev !== rootDevice) { kinds.set(path, "stay"); continue; }
      try { const target = await destination(path, folder, taken); planned.add(pathKey(target)); plan.push({ path, target }); }
      catch (error) { fail(error); }
    }
    // Only a destination that Git ignores is safe: a private folder that Git shares (a wrong setting, a negated rule)
    // would put these files into the next commit. One check for all of them; the others stay where they are.
    const ignoredTargets = plan.length ? await this.ignoredPaths(plan.map(item => item.target)) : new Set();
    for (const { path, target } of plan) {
      try {
        if (!ignoredTargets.has(nfc(target))) throw Object.assign(new Error("not ignored"), { code: "UNIGNORED" });
        await this.fs.mkdir(nodePath.dirname(this.workFile(target)), { recursive: true });
        if (await this.lexists(target)) throw Object.assign(new Error("taken"), { code: "EEXIST" });
        await this.fs.rename(this.workFile(path), this.workFile(target));
        moved.push({ from: path, to: target });
      } catch (error) { fail(error); }
    }
    // Folders that only system files keep once the member files left (a file that stays or waits keeps its folder).
    const byName = new Map([...kinds].map(([path, kind]) => [nfc(path.replace(/\/$/, "")), kind]));
    const order = candidateFolders([...kinds.keys()]), verdict = new Map();
    for (const item of order) {
      let entries;
      try {
        // A folder on another volume (a mount point and everything below it) is never cleaned up.
        if ((await this.fs.lstat(this.workFile(item))).dev !== rootDevice) { verdict.set(nfc(item), false); continue; }
        entries = await this.fs.readdir(this.workFile(item), { withFileTypes: true });
      } catch { verdict.set(nfc(item), false); continue; }
      let empty = true;
      for (const entry of entries) {
        const rel = nfc(`${item}/${entry.name}`);
        empty = entry.isDirectory() ? verdict.get(rel) === true : byName.get(rel) === "system";
        if (!empty) break;
      }
      verdict.set(nfc(item), empty);
    }
    const removable = order.filter(item => verdict.get(nfc(item)) === true), refused = [];
    for (const item of removable) {
      if (refused.some(other => other.startsWith(`${item}/`))) { refused.push(item); continue; }
      try {
        for (const entry of await this.fs.readdir(this.workFile(item), { withFileTypes: true })) {
          if (entry.isDirectory()) continue;
          if (byName.get(nfc(`${item}/${entry.name}`)) !== "system") throw Object.assign(new Error("changed"), { code: "ENOTEMPTY" });
          await this.fs.unlink(nodePath.join(this.workFile(item), entry.name));
        }
        await this.fs.rmdir(this.workFile(item));
      } catch (error) { refused.push(item); fail(error); }
    }
    const removed = topmost(removable.filter(item => !refused.includes(item)));
    const secrets = [...kinds.values()].filter(kind => kind === "secret").length;
    const result = { at: started, folder, moved: moved.length, removed: removed.length, secrets, waiting, failed };
    this.set({ privateSort: result });
    if (moved.length || removed.length) {
      await this.recordPrivate(started, moved, removed);
      try { this.log?.info?.("private.sorted", { moved: moved.length, removed: removed.length, secrets, waiting, failed }, { keep: true }); } catch { /* Diagnostics only. */ }
    }
    if (moved.length || removed.length || secrets) { try { this.hooks.onPrivateSorted?.({ ...result }); } catch { /* The notice is a courtesy. */ } }
    return { ...result, errors };
  }
  async lexists(path) {
    try { await this.fs.lstat(this.workFile(path)); return true; }
    catch (error) { return !["ENOENT", "ENOTDIR"].includes(error?.code); }
  }
  // The paths of `paths` (NFC) that Git ignores (git check-ignore, which counts a tracked path as not ignored).
  // check-ignore refuses --literal-pathspecs, and a name that starts with ":" would read as pathspec magic: each path goes
  // in as "./<path>", which Git echoes back as given. One path that Git cannot judge (for example one behind a symbolic
  // link) fails the whole batch; then each path is asked about alone, and such a path counts as not ignored.
  async ignoredPaths(paths) {
    const batch = async list => {
      if (!list.length) return new Set();
      const result = await this.git.run(["check-ignore", "-z", "--stdin"], { input: list.map(path => `./${path}\0`).join(""), ok: [0, 1], literal: false });
      return new Set(result.stdout.toString("utf8").split("\0").filter(Boolean).map(path => nfc(path.replace(/^\.\//, ""))));
    };
    try { return await batch(paths); }
    catch (error) { if (error?.code !== 128) throw error; }
    // A destination behind a symbolic link counts as not ignored without asking Git; the rest goes in one batch again.
    const linked = new Map();
    const throughLink = async path => {
      const parts = path.split("/");
      for (let depth = 1; depth < parts.length; depth += 1) {
        const folder = parts.slice(0, depth).join("/");
        if (!linked.has(folder)) { let link = false; try { link = (await this.fs.lstat(this.workFile(folder))).isSymbolicLink(); } catch { link = false; } linked.set(folder, link); }
        if (linked.get(folder)) return true;
      }
      return false;
    };
    const rest = [];
    for (const path of paths) if (!(await throughLink(path))) rest.push(path);
    try { return await batch(rest); }
    catch (error) { if (error?.code !== 128) throw error; }
    const ignored = new Set();
    for (const path of rest) {
      const result = await this.git.run(["check-ignore", "-q", "--", `./${path}`], { ok: [0, 1, 128], literal: false });
      if (result.code === 0) ignored.add(nfc(path));
    }
    return ignored;
  }
  // Whether a *.key file is a Keynote document: a large one is, without reading it (an evicted cloud copy stays evicted);
  // a small one is when it starts like a ZIP archive, not a private key.
  async keynoteFile(path) {
    let handle = null;
    try {
      const stat = await this.fs.lstat(this.workFile(path));
      if (!stat.isFile()) return false;
      if (stat.size >= KEYNOTE_MIN_BYTES) return true;
      handle = await this.fs.open(this.workFile(path), "r");
      const bytes = Buffer.alloc(4), { bytesRead } = await handle.read(bytes, 0, 4, 0);
      return isZip(bytes.subarray(0, bytesRead));
    } catch { return false; }
    finally { try { await handle?.close(); } catch { /* Closed already. */ } }
  }
  // The local record of a sort's moves and removals (.git/orbit-sync/private-moves.jsonl), one JSON line each.
  async recordPrivate(at, moved, removed) {
    if (!this.gitDir) return;
    const when = new Date(at).toISOString();
    const lines = [...moved.map(item => JSON.stringify({ at: when, from: item.from, to: item.to })), ...removed.map(folder => JSON.stringify({ at: when, removed: folder }))];
    try {
      const file = this.gitFile(MOVES_LOG.split("/").join(nodePath.sep));
      await this.fs.mkdir(nodePath.dirname(file), { recursive: true });
      await this.fs.appendFile(file, `${lines.join("\n")}\n`, "utf8");
    } catch { /* The files are in place already; the record is a convenience. */ }
  }

  // Fast-forward, or a merge computed in Git's object database (git merge-tree, Git 2.38+): conflicts are resolved in a
  // private temporary index and only the finished, checked merge commit reaches the working tree, through a fast-forward.
  // Open notes never see conflict markers, and Obsidian merges the new file into an editor that has unsaved text
  // (verified on 1.14).
  async integrate(repo, ahead) {
    const before = await this.git.trimmed(["rev-parse", "HEAD"]);
    let target = repo.tracking;
    if (ahead) { target = await this.step("merge", () => this.mergeInMemory(repo, before)); this.stats.merges += 1; }
    await this.checkPause();
    await this.onBranch(repo);
    await this.git.run(["merge", "--ff-only", "--quiet", target]);
    this.stats.pulls += 1;
    const changed = await this.git.fields(["diff", "--name-only", "-z", before, "HEAD"]);
    if (changed.length) {
      // A pull that deleted or moved tracked paths can leave folders that only ignored files keep: the private sort runs
      // after this cycle (only while a private folder is set), also when files that wait for a retry made it due already.
      if (this.privateSeen && (!this.privateDue || this.privateRetryAt)) {
        let deleted = true;
        try { deleted = (await this.git.fields(["diff", "--name-only", "--no-renames", "--diff-filter=D", "-z", before, "HEAD"])).length > 0; }
        catch { deleted = true; }
        if (deleted) { this.privateDue = true; this.privateRetryAt = 0; }
      }
      await this.hooks.afterIntegrate?.({ changed, before, git: this.git });
      if (changed.some(path => [1, 2].some(layout => within(path, storePath(layout, "conflicts"))))) this.hooks.onConflicts?.();
    }
    return changed;
  }
  // Returns the merge commit.
  async mergeInMemory(repo, before) {
    const theirs = await this.git.trimmed(["rev-parse", repo.tracking]);
    // No directory-rename detection: when one side moved the Orbit store, a file the other side added to a legacy folder
    // would follow the folder's majority into whichever month folder got most files. It stays at its legacy path, and
    // Orbit Identity's tidy pass files it by its own time. File rename detection stays on.
    const result = await this.git.run(["-c", "merge.directoryRenames=false", "merge-tree", "--write-tree", "-z", "--no-messages", before, theirs], { ok: [0, 1] });
    const fields = result.stdout.toString("utf8").split("\0"), tree = fields[0];
    const mergeBase = (await this.git.run(["merge-base", before, theirs], { ok: [0, 1] })).stdout.toString("utf8").trim();
    if (!mergeBase) throw new Error("The local and remote histories share no commit.");
    // Each merge has its own index file; another merge's file is never read, reused or deleted.
    const index = this.gitFile(`${INDEX}${randomUUID()}`), env = { GIT_INDEX_FILE: index }, touched = new Set();
    try {
      await this.git.run(["read-tree", tree], { env });
      const stages = new Map();
      for (const entry of fields.slice(1)) {
        if (!entry) break;
        this.addStage(stages, entry);
      }
      await this.resolve({ stages, ours: before, theirs, mergeBase, touched, tree,
        read: async path => this.blobAt(`${tree}:${path}`),
        put: async (path, content, mode) => { const sha = await this.hashBlob(path, content); await this.git.run(["update-index", "--add", "--cacheinfo", `${fileMode(mode)},${sha},${path}`], { env }); touched.add(path); },
        putEntry: async (path, mode, sha) => { await this.git.run(["update-index", "--add", "--cacheinfo", `${mode},${sha},${path}`], { env }); touched.add(path); },
        drop: async path => { await this.git.run(["update-index", "--force-remove", "--", path], { env }); touched.add(path); } });
      const merged = await this.git.trimmed(["write-tree"], { env });
      await this.verifyMerge({ merged, before, theirs, mergeBase, touched });
      const message = `Merge remote-tracking branch '${repo.remote}/${repo.remoteBranch}' into ${repo.branch}`;
      return await this.git.trimmed(["commit-tree", merged, "-p", before, "-p", theirs, "-m", message]);
    } finally { await this.fs.unlink(index).catch(() => {}); }
  }
  // The last check before anything reaches the working tree: the merge may differ from either side only at paths that one
  // of the sides changed or that the resolution wrote. Git's rename detection may carry one side's edit to the other side's
  // new name, so either side's changes count; a path that neither side touched (a lost file) always fails the check.
  async verifyMerge({ merged, before, theirs, mergeBase, touched }) {
    const names = async (a, b) => new Set(await this.git.fields(["diff", "--name-only", "--no-renames", "-z", a, b]));
    const changed = new Set([...(await names(mergeBase, theirs)), ...(await names(mergeBase, before)), ...touched]);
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
  // Whether a commit has the store's layout marker, under either spelling of the store root.
  async storeMarker(rev) {
    const marker = markerPath(), rest = marker.slice(marker.indexOf("/"));
    for (const top of AGENT_FOLDERS.store) if (await this.present(rev, `${top}${rest}`)) return true;
    return false;
  }
  // A folder path spelled as `treeish` spells its first segment (an agent folder whose name changed only in case); kept
  // as it is when the tree has no such folder.
  async spellIn(treeish, folder) {
    if (!agentFolderOf(folder)) return folder;
    const [top, ...rest] = folder.split("/");
    const names = await this.git.fields(["ls-tree", "-z", "--name-only", treeish], { ok: [0, 128] });
    const found = names.find(name => name.toLowerCase() === top.toLowerCase());
    return found ? [found, ...rest].join("/") : folder;
  }
  async hashBlob(path, content) { return (await this.git.text(["hash-object", "-w", "--stdin", `--path=${path}`], { input: content })).trim(); }
  // Resolves every conflicted path, repairs JSON that Git merged line by line into invalid JSON, treats Excalidraw drawings
  // changed on both sides as conflicts, and adds the conflict records. `put`, `putEntry`, `drop` and `read` write to and
  // read from the merge being built.
  async resolve({ stages, ours, theirs, mergeBase, touched, tree = null, read, put, putEntry, drop }) {
    const members = (await this.hooks.members?.()) || [], records = [], at = this.clock.now();
    // The last author of the path on that side; for a path that side deleted or never had, its newest commit's author.
    const author = async (rev, path) => {
      let line = (await this.git.text(["log", "-1", "--format=%ae%x00%an", rev, "--", path], { ok: [0, 128] })).trim();
      if (!line) line = (await this.git.text(["log", "-1", "--format=%ae%x00%an", rev], { ok: [0, 128] })).trim();
      const [email, name] = line.split("\0");
      return loginOf(email, name, members);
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
    // The newer side of a derived file: the side whose last commit of the path is later (ours on a tie).
    const newerSide = async path => {
      const time = async rev => Number((await this.git.text(["log", "-1", "--format=%ct", rev, "--", path], { ok: [0, 128] })).trim()) || 0;
      return (await time(theirs)) > (await time(ours)) ? "theirs" : "ours";
    };
    // A merge where either side has moved the store treats the legacy root as derived, also on a device whose own layout
    // switches only after this merge.
    const markerOurs = await this.storeMarker(ours), markerTheirs = await this.storeMarker(theirs), moved = markerOurs || markerTheirs;
    const derived = (path, base) => { try { return (moved && inLayout(storeCanon(path), 1)) || Boolean(this.settings.derived?.(path, base)); } catch { return false; } };
    const merge = async (path, base, mine, other, mode) => {
      // Append-only diagnostics: both sides' lines, nothing recorded.
      if (diagnosticsPath(path)) { if (mine === null && other === null) await drop(path); else await put(path, unionLines(mine, other), mode); return; }
      const theirsLogin = await author(theirs, path);
      const result = mergeFile({ path, base, ours: mine, theirs: other, theirsLogin, now: new Date(at) });
      if (derived(path, base) && (result.conflicts.length || result.copies.length)) {
        // No record and no copy: the newer side stays whole, and the next scan rewrites the file anyway.
        const keep = (await newerSide(path)) === "theirs" ? other : mine;
        if (keep === null) await drop(path); else await put(path, keep, mode);
        return;
      }
      if (result.content === null) await drop(path); else await put(path, result.content, mode);
      for (const copy of result.copies) await put(copy.path, copy.content, "100644");
      for (const conflict of result.conflicts) {
        const item = await record(path, conflict);
        // Long passages go to a copy of the other side's file; the record keeps the place, not the text.
        if (["quote", "base", "ours", "theirs"].some(key => capText(item[key]) === null) && other) {
          if (!item.copyPath) { item.copyPath = copyPath(path, theirsLogin, new Date(at)); await put(item.copyPath, other, "100644"); }
          for (const key of ["quote", "base", "ours", "theirs"]) item[key] = capText(item[key]) ?? "";
        }
      }
    };
    const blob = async entry => (entry ? (await this.git.run(["cat-file", "blob", entry.sha])).stdout : null);
    for (const [path, entry] of stages) {
      const [base, mine, other] = [entry[1], entry[2], entry[3]];
      // Symbolic links and submodules are never rewritten as files: ours stays (theirs when ours is gone).
      if ([base, mine, other].some(item => item && SPECIAL.has(item.mode))) {
        const keep = mine || other;
        if (keep) await putEntry(path, keep.mode, keep.sha); else await drop(path);
        await record(path, { kind: "special" });
        continue;
      }
      // A file and a folder with the same name: Git stores the file as `name~<commit>`; it becomes a readable copy.
      const aside = /^(.*[^/])~[^/~]+$/.exec(path);
      if (aside && !base && !(mine && other) && !(await this.present(ours, path)) && !(await this.present(theirs, path))) {
        const keep = mine || other, side = mine ? ours : theirs, original = aside[1];
        const copy = copyPath(original, await author(side, original), new Date(at));
        await drop(path); await putEntry(copy, fileMode(keep.mode), keep.sha); touched.add(original);
        await record(original, { kind: "moved", copyPath: copy });
        continue;
      }
      // Deleted on one side and changed or renamed on the other: the file stays as that side has it, and the record says
      // who deleted it, so the deleter can still delete it on purpose.
      // One side moved the store and the other deleted the legacy file before it knew of the move (an unarchive, a
      // restore, a resolved conflict, a removed hint): the deletion wins, without a record.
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
    const changedHere = new Set(await this.git.fields(["diff", "--name-only", "--no-renames", "-z", mergeBase, ours]));
    for (const path of await this.git.fields(["diff", "--name-only", "--no-renames", "-z", mergeBase, theirs])) {
      if (!changedHere.has(path) || stages.has(path)) continue;
      const ext = extension(path);
      if (!["json", "canvas", "excalidraw.md"].includes(ext)) continue;
      const merged = await read(path);
      if (merged === null) continue;
      if (ext !== "excalidraw.md") { try { JSON.parse(merged.toString("utf8")); continue; } catch { /* Redo it structurally below. */ } }
      // Drawings that Git merged line by line are a guess at best: ours stays and theirs becomes a copy.
      await merge(path, await this.blobAt(`${mergeBase}:${path}`), await this.blobAt(`${ours}:${path}`), await this.blobAt(`${theirs}:${path}`), "100644");
    }
    let folder = typeof this.settings.conflictFolder === "function" ? this.settings.conflictFolder() : this.settings.conflictFolder;
    // The merged tree decides the store's spelling, so a record never starts a second folder that differs only in case.
    if (records.length && tree) folder = await this.spellIn(tree, folder);
    for (const item of records) await put(`${folder}/${item.id}.json`, Buffer.from(JSON.stringify(item, null, 2) + "\n", "utf8"), "100644");
    if (records.length) {
      this.stats.conflicts += records.length;
      try { this.log?.info?.("sync.conflict", { count: records.length, items: records.slice(0, 20).map(item => ({ path: item.path, kind: item.kind })) }, { keep: true }); } catch { /* Diagnostics only. */ }
      this.hooks.onConflicts?.(records);
    }
    return records;
  }
}

module.exports = { scrubText, SyncEngine, SyncStop, commitTitle, invalidName, parseStatus, overwrittenPaths, loginOf, versionAtLeast, PAUSE, HOT_MS, DERIVED, unsharedName };
