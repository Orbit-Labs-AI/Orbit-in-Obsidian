"use strict";

// The Orbit Sync cycle: commit local changes, fetch, integrate (fast-forward, or a merge built in Git's object database
// with every conflict resolved in JavaScript), push, and retry push races. No Obsidian imports: the plugin injects Git, the
// file system, the clock and the editor hooks, so a Node script can drive the same engine against scratch repositories.
const nodePath = require("node:path");
const { randomUUID } = require("node:crypto");
const { classify } = require("./git");
const { mergeFile, copyPath, extension } = require("./merge");
const { storePath, place, inLayout, currentLayout, MARKER } = require("../../orbit-collab-core/store-layout");
const within = (path, folder) => typeof path === "string" && path.startsWith(`${folder}/`);

const PAUSE = "orbit-sync.pause", INDEX = "orbit-sync-index-", STALE_LOCK = 10 * 60000, MIN_GIT = [2, 38];
// One cycle per vault at a time, across engine instances and plugin reloads in this window.
const LOCKS = Symbol.for("orbit-sync.locks");
const BACKOFF = [10000, 30000, 60000, 300000], AUTH_RETRY = 300000, ERROR_RETRY = 60000, PUSH_TRIES = 6;
const DEBOUNCE = 3000, MAX_WAIT = 15000, MAX_BYTES = 50 * 1048576, CAP = 20480;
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
const DERIVED = (path, base = undefined) => [1, 2].some(layout => within(path, storePath(layout, "index")) && path.endsWith(".json") || path === storePath(layout, "members"))
  || (base === null && SEED.some(pattern => pattern.test(path))) || (currentLayout() === 2 && inLayout(path, 1));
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
    this.state = { state: "idle", message: "", detail: "", at: 0, ahead: 0, behind: 0, skipped: [], setAside: [], paused: null, next: 0, branch: "", upstream: "", staleLock: false };
    this.held = new Set();
    this.failures = 0; this.running = null; this.again = false; this.stopped = true; this.timer = null; this.touchTimer = null; this.firstTouch = 0;
  }
  status() { return { ...this.state, skipped: [...this.state.skipped], setAside: [...this.state.setAside], running: Boolean(this.running) }; }
  set(patch) { Object.assign(this.state, patch); this.hooks.onStatus?.(this.status()); }
  sleep(ms) { return new Promise(resolve => this.clock.setTimeout(resolve, ms)); }

  // Scheduling: one cycle at a time, a fetch timer, and debounced vault changes (3 s, at most 15 s while edits continue).
  start() { this.stopped = false; return this.sync("startup"); }
  stop() { this.stopped = true; this.clock.clearTimeout(this.timer); this.clock.clearTimeout(this.touchTimer); this.timer = this.touchTimer = null; }
  schedule(delay, reason = "timer") {
    if (this.stopped) return;
    this.clock.clearTimeout(this.timer);
    this.set({ next: this.clock.now() + delay });
    this.timer = this.clock.setTimeout(() => { this.timer = null; void this.sync(reason); }, delay);
  }
  touch() {
    // Offline or signed out, edits wait for the backoff timer instead of starting cycles that fail the same way.
    if (this.stopped || ["offline", "auth", "unsupported", "error"].includes(this.state.state)) return;
    const now = this.clock.now();
    if (!this.touchTimer) this.firstTouch = now;
    this.clock.clearTimeout(this.touchTimer);
    const delay = Math.max(0, Math.min(DEBOUNCE, this.firstTouch + MAX_WAIT - now));
    this.touchTimer = this.clock.setTimeout(() => { this.touchTimer = null; void this.sync("change"); }, delay);
  }
  // reason "hot": a fast timer cycle while the note in front is busy; it only fetches and integrates (and pushes what is
  // already committed). Commits keep the edit debounce, so typing in a hot note is not committed every 3 s.
  sync(reason = "manual") {
    if (this.running) { this.again = true; if (reason !== "hot") this.againFull = true; return this.running; }
    this.running = (async () => {
      let delay = this.settings.fetchMs, next = reason, nextReason = "timer";
      try {
        do { this.again = false; this.againFull = false; delay = await this.cycle(next); if (this.againFull) next = "change"; } while (this.again && !this.stopped);
      } finally { this.running = null; }
      if (delay === this.settings.fetchMs && this.state.state === "synced" && delay > HOT_MS) {
        try { if (this.hooks.hot?.()) { delay = HOT_MS; nextReason = "hot"; } } catch { /* The normal interval stays. */ }
      }
      this.schedule(delay, nextReason);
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
  async cycleLocked(reason) {
    try {
      const repo = await this.preflight();
      if (!repo) return this.state.state === "paused" ? this.settings.fetchMs : this.state.state === "waiting" ? 2000 : ERROR_RETRY;
      this.set({ state: "syncing", reason });
      await this.hooks.saveEditors?.();
      await this.onBranch(repo);
      if (reason !== "hot") await this.commitLocal(repo);
      let pushes = 0, dirty = 0;
      for (;;) {
        await this.checkPause();
        await this.fetch(repo);
        let { ahead, behind } = await this.counts(repo);
        if (behind) {
          try { await this.integrate(repo, ahead); }
          catch (error) {
            // Text typed after the commit blocks the fast-forward: commit it too and try again.
            // Files this device does not commit (held settings, skipped files) are set aside first, so they cannot block
            // every later pull.
            if (classify(error.stderr || error.message) === "dirty" && dirty++ < 3) {
              await this.setAside(error.stderr || error.message);
              await this.hooks.saveEditors?.(); await this.onBranch(repo); await this.commitLocal(repo); continue;
            }
            throw error;
          }
          ({ ahead, behind } = await this.counts(repo));
        }
        this.set({ ahead, behind });
        if (!ahead) break;
        await this.checkPause();
        await this.onBranch(repo);
        await this.checkOutgoing(repo);
        try { await this.git.run(["push", "--porcelain", repo.remote, `refs/heads/${repo.branch}:refs/heads/${repo.remoteBranch}`], { timeout: 120000 }); break; }
        catch (error) {
          // Another member pushed first (or GitHub's ref lock raced): fetch, integrate and push again, never force.
          if (classify(`${error.stderr || error.message}\n${error.stdout || ""}`) === "rejected" && ++pushes < PUSH_TRIES) { await this.sleep(300 + Math.floor(this.clock.random() * 1200)); continue; }
          throw error;
        }
      }
      const counts = await this.counts(repo);
      this.failures = 0;
      this.set({ state: "synced", message: "", detail: "", at: this.clock.now(), ...counts });
      return this.settings.fetchMs;
    } catch (error) {
      return this.fail(error);
    }
  }
  async fail(error) {
    if (error instanceof SyncStop) {
      this.set({ state: error.state, message: error.message, detail: error.detail });
      return error.state === "paused" ? this.settings.fetchMs : ERROR_RETRY;
    }
    const kind = error?.code === "ENOENT" ? "unavailable" : classify(error?.stderr || error?.message);
    const detail = String(error?.message || error).slice(0, 2000);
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
    const branch = (await this.git.run(["symbolic-ref", "--short", "-q", "HEAD"], { ok: [0, 1] })).stdout.toString("utf8").trim();
    if (!branch) { this.set({ state: "blocked", message: "No branch is checked out", detail: "" }); return null; }
    // This device syncs one branch (saved at the first takeover); any other checked-out branch is left alone.
    if (this.settings.branch && branch !== this.settings.branch) {
      this.set({ state: "blocked", message: "Another branch is checked out. Orbit Sync syncs only its own branch on this device; switch back to sync.", detail: `${this.settings.branch} → ${branch}`, branch });
      return null;
    }
    const remote = (await this.git.run(["config", "--get", `branch.${branch}.remote`], { ok: [0, 1] })).stdout.toString("utf8").trim();
    const merge = (await this.git.run(["config", "--get", `branch.${branch}.merge`], { ok: [0, 1] })).stdout.toString("utf8").trim();
    if (!remote || remote === "." || !merge.startsWith("refs/heads/")) { this.set({ state: "blocked", message: "The branch has no upstream branch", detail: branch }); return null; }
    const remoteBranch = merge.slice("refs/heads/".length), tracking = `refs/remotes/${remote}/${remoteBranch}`;
    const repo = this.repo = { branch, remote, remoteBranch, tracking };
    this.set({ branch, upstream: `${remote}/${remoteBranch}` });
    return repo;
  }
  // An agent or a person may check out another branch mid-cycle; nothing is committed, merged or pushed on it.
  async onBranch(repo) {
    const branch = (await this.git.run(["symbolic-ref", "--short", "-q", "HEAD"], { ok: [0, 1] })).stdout.toString("utf8").trim();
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
  async counts(repo) {
    const exists = (await this.git.run(["rev-parse", "--verify", "-q", repo.tracking], { ok: [0, 1] })).code === 0;
    if (!exists) return { ahead: Number(await this.git.trimmed(["rev-list", "--count", "HEAD"])), behind: 0 };
    const [ahead, behind] = (await this.git.trimmed(["rev-list", "--left-right", "--count", `HEAD...${repo.tracking}`])).split(/\s+/).map(Number);
    return { ahead, behind };
  }
  async fetch(repo) {
    await this.git.run(["fetch", "--no-tags", "--quiet", repo.remote, `+refs/heads/${repo.remoteBranch}:${repo.tracking}`], { timeout: 120000 });
  }

  async commitLocal() {
    const entries = parseStatus(await this.git.text(["status", "--porcelain=v1", "-z", "--untracked-files=all"]));
    if (!entries.length) { if (this.state.skipped.length) this.set({ skipped: [] }); return 0; }
    // Tracked means in HEAD: anything only staged (agents' `git add`, Obsidian Git's views) passes the same checks.
    const tracked = new Set(await this.git.fields(["ls-tree", "-r", "-z", "--name-only", "HEAD"], { ok: [0, 128] })), lower = new Map();
    const dotFolders = new Set();
    for (const path of tracked) { lower.set(path.toLowerCase(), path); const slash = path.indexOf("/"); if (slash > 0 && path[0] === ".") dotFolders.add(path.slice(0, slash)); }
    const candidates = new Map(), skipped = [];
    for (const entry of entries) {
      if (UNMERGED.has(entry.x + entry.y)) continue;
      // A staged rename lists its source too; the source is gone, which update-index --remove records.
      const items = [{ path: entry.path, x: entry.x, y: entry.y }, ...(entry.from ? [{ path: entry.from, x: "D", y: " ", source: true }] : [])];
      for (const item of items) {
        // The source of a rename whose new name is not synced stays as it is in this commit.
        if (item.source && skipped.some(other => other.path === entry.path)) { skipped.push({ path: item.path, reason: "renamed to a name that is not synced" }); continue; }
        const path = item.path;
        if (path.endsWith("/") || candidates.has(path)) continue;
        const added = !tracked.has(path) && item.x !== "D", deleted = item.y === "D" || (item.x === "D" && item.y === " ");
        let reason = added ? invalidName(path) || unsharedName(path, dotFolders) : "";
        if (!reason && added) {
          const other = lower.get(path.toLowerCase());
          if (other && other !== path) reason = "name differs from another file only in letter case";
          else lower.set(path.toLowerCase(), path);
        }
        if (!reason && !deleted) {
          try { if ((await this.fs.stat(this.workFile(path))).size > this.settings.maxBytes) reason = "larger than 50 MB"; } catch { /* Gone since status: recorded as removed. */ }
        }
        if (reason) skipped.push({ path, reason });
        else candidates.set(path, { path, x: item.x, y: item.y, status: item.x + item.y, untracked: item.x === "?" });
      }
    }
    this.set({ skipped });
    const list = [...candidates.values()];
    const filtered = this.hooks.filterCommit ? await this.hooks.filterCommit(list) : { stage: list.map(item => item.path), revert: [] };
    const named = items => (items || []).map(item => (typeof item === "string" ? item : item?.path)).filter(path => candidates.has(path));
    const reverting = named(filtered?.revert), revert = reverting.filter(path => tracked.has(path)), unstage = reverting.filter(path => !tracked.has(path));
    if (revert.length) { await this.git.chunked(["checkout", "HEAD"], revert); await this.hooks.afterRevert?.(revert); }
    // A reverted path that HEAD does not have leaves the index and stays on disk.
    if (unstage.length) await this.git.chunked(["rm", "--cached", "-q", "--ignore-unmatch"], unstage);
    const stage = named(filtered?.stage).filter(path => !reverting.includes(path));
    // Held and skipped paths that were staged by hand go back to HEAD in the index, so the commit carries only what the
    // checks allowed.
    this.held = new Set([...skipped.map(item => item.path), ...list.map(item => item.path).filter(path => !stage.includes(path) && !reverting.includes(path))]);
    if (this.held.size) await this.git.chunked(["reset", "-q"], [...this.held]);
    // update-index adds what exists and removes what is gone (deleted, renamed away, vanished since status) without the
    // pathspec errors `git add` gives for paths that exist nowhere.
    if (stage.length) await this.git.run(["update-index", "--add", "--remove", "-z", "--stdin"], { input: Buffer.from(stage.map(path => `${path}\0`).join(""), "utf8") });
    const staged = await this.git.fields(["diff", "--cached", "--name-only", "-z"]);
    if (!staged.length) return 0;
    // Editing-session trailers (orbit-collab-core/editing.js) go in a second paragraph; the title keeps its format. A
    // failing hook never stops the commit.
    let trailer = "";
    try { trailer = String((await this.hooks.commitTrailer?.(staged)) || "").trim(); } catch { trailer = ""; }
    const message = ["-m", commitTitle(new Date(this.clock.now()), staged.length), ...(trailer ? ["-m", trailer] : [])];
    const result = await this.git.run(["commit", "-q", ...message], { ok: [0, 1] });
    if (result.code === 1) {
      const output = `${result.stdout.toString("utf8")}\n${result.stderr}`.trim();
      if (/nothing to commit|nothing added to commit|no changes added to commit/i.test(output)) return 0;
      throw new SyncStop("error", "A Git hook stopped the commit", output.slice(0, 2000));
    }
    try { this.hooks.afterCommit?.(staged); } catch { /* Bookkeeping only. */ }
    return staged.length;
  }

  // Fast-forward, or a merge computed in Git's object database (git merge-tree, Git 2.38+): conflicts are resolved in a
  // private temporary index and only the finished, checked merge commit reaches the working tree, through a fast-forward.
  // Open notes never see conflict markers, and Obsidian merges the new file into an editor that has unsaved text
  // (verified on 1.14).
  async integrate(repo, ahead) {
    const before = await this.git.trimmed(["rev-parse", "HEAD"]);
    let target = repo.tracking;
    if (ahead) target = await this.mergeInMemory(repo, before);
    await this.checkPause();
    await this.onBranch(repo);
    await this.git.run(["merge", "--ff-only", "--quiet", target]);
    const changed = await this.git.fields(["diff", "--name-only", "-z", before, "HEAD"]);
    if (changed.length) {
      await this.hooks.afterIntegrate?.({ changed, before, git: this.git });
      if (changed.some(path => [1, 2].some(layout => path.startsWith(`${storePath(layout, "conflicts")}/`)))) this.hooks.onConflicts?.();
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
      await this.resolve({ stages, ours: before, theirs, mergeBase, touched,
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
  async hashBlob(path, content) { return (await this.git.text(["hash-object", "-w", "--stdin", `--path=${path}`], { input: content })).trim(); }
  // Resolves every conflicted path, repairs JSON that Git merged line by line into invalid JSON, treats Excalidraw drawings
  // changed on both sides as conflicts, and adds the conflict records. `put`, `putEntry`, `drop` and `read` write to and
  // read from the merge being built.
  async resolve({ stages, ours, theirs, mergeBase, touched, read, put, putEntry, drop }) {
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
    const markerOurs = await this.present(ours, MARKER), markerTheirs = await this.present(theirs, MARKER), moved = markerOurs || markerTheirs;
    const derived = (path, base) => { try { return (moved && inLayout(path, 1)) || Boolean(this.settings.derived?.(path, base)); } catch { return false; } };
    const merge = async (path, base, mine, other, mode) => {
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
      if (base && !mine !== !other && markerOurs !== markerTheirs && inLayout(path, 2) && (mine ? markerOurs : markerTheirs)) {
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
    const folder = typeof this.settings.conflictFolder === "function" ? this.settings.conflictFolder() : this.settings.conflictFolder;
    for (const item of records) await put(`${folder}/${item.id}.json`, Buffer.from(JSON.stringify(item, null, 2) + "\n", "utf8"), "100644");
    if (records.length) this.hooks.onConflicts?.(records);
    return records;
  }
}

module.exports = { SyncEngine, SyncStop, commitTitle, invalidName, parseStatus, overwrittenPaths, loginOf, versionAtLeast, PAUSE, HOT_MS, DERIVED, unsharedName };
