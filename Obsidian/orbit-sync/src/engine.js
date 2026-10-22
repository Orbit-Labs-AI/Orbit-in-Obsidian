"use strict";

// The Orbit Sync cycle: commit local changes, fetch, integrate (fast-forward or merge with every conflict resolved in
// JavaScript), push, and retry push races. No Obsidian imports: the plugin injects Git, the file system, the clock and the
// editor hooks, so a Node script can drive the same engine against scratch repositories.
const nodePath = require("node:path");
const { randomUUID } = require("node:crypto");
const { classify, GitError } = require("./git");
const { mergeFile, copyPath, extension } = require("./merge");

const PAUSE = "orbit-sync.pause", MARKER = "orbit-sync.merging";
const BACKOFF = [10000, 30000, 60000, 300000], AUTH_RETRY = 300000, ERROR_RETRY = 60000, PUSH_TRIES = 6;
const DEBOUNCE = 3000, MAX_WAIT = 15000, MAX_BYTES = 50 * 1048576, CAP = 20480;
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i;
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
    if (entry.x === "R" || entry.x === "C") entry.from = fields[++index];
    entries.push(entry);
  }
  return entries;
}
const UNMERGED = new Set(["DD", "AU", "UD", "UA", "DU", "AA", "UU"]);
// GitHub noreply addresses carry the login; the members file maps names for everything else.
function loginOf(email, name, members = []) {
  const match = /^(?:\d+\+)?([^@]+)@users\.noreply\.github\.com$/i.exec(String(email || "").trim());
  if (match) return match[1].toLowerCase();
  const lower = String(name || "").trim().toLowerCase(), local = String(email || "").split("@")[0].toLowerCase();
  const member = members.find(item => [String(item.id || "").toLowerCase(), String(item.label || "").toLowerCase()].some(value => value && (value === lower || value === local)));
  return member ? String(member.id) : lower || local || "unknown";
}
const fileMode = mode => (/^100(644|755)$/.test(mode) ? mode : "100644");
const capText = value => (Buffer.byteLength(value || "", "utf8") > CAP ? null : value || "");

class SyncEngine {
  // options: { git, fs (fs.promises), root, clock: { now, setTimeout, clearTimeout, random }, hooks, settings }
  constructor({ git, fs, root, clock = {}, hooks = {}, settings = {} }) {
    this.git = git; this.fs = fs; this.root = root; this.hooks = hooks;
    this.clock = { now: () => Date.now(), setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: id => clearTimeout(id), random: Math.random, ...clock };
    this.settings = { fetchMs: 10000, conflictFolder: "Agent/collaboration/conflicts", maxBytes: MAX_BYTES, ...settings };
    this.state = { state: "idle", message: "", detail: "", at: 0, ahead: 0, behind: 0, skipped: [], paused: null, next: 0, branch: "", upstream: "" };
    this.failures = 0; this.running = null; this.again = false; this.stopped = true; this.timer = null; this.touchTimer = null; this.firstTouch = 0;
  }
  status() { return { ...this.state, skipped: [...this.state.skipped], running: Boolean(this.running) }; }
  set(patch) { Object.assign(this.state, patch); this.hooks.onStatus?.(this.status()); }
  sleep(ms) { return new Promise(resolve => this.clock.setTimeout(resolve, ms)); }

  // Scheduling: one cycle at a time, a fetch timer, and debounced vault changes (3 s, at most 15 s while edits continue).
  start() { this.stopped = false; return this.sync("startup"); }
  stop() { this.stopped = true; this.clock.clearTimeout(this.timer); this.clock.clearTimeout(this.touchTimer); this.timer = this.touchTimer = null; }
  schedule(delay) {
    if (this.stopped) return;
    this.clock.clearTimeout(this.timer);
    this.set({ next: this.clock.now() + delay });
    this.timer = this.clock.setTimeout(() => { this.timer = null; void this.sync("timer"); }, delay);
  }
  touch() {
    if (this.stopped) return;
    const now = this.clock.now();
    if (!this.touchTimer) this.firstTouch = now;
    this.clock.clearTimeout(this.touchTimer);
    const delay = Math.max(0, Math.min(DEBOUNCE, this.firstTouch + MAX_WAIT - now));
    this.touchTimer = this.clock.setTimeout(() => { this.touchTimer = null; void this.sync("change"); }, delay);
  }
  sync(reason = "manual") {
    if (this.running) { this.again = true; return this.running; }
    this.running = (async () => {
      let delay = this.settings.fetchMs;
      try {
        do { this.again = false; delay = await this.cycle(reason); } while (this.again && !this.stopped);
      } finally { this.running = null; }
      this.schedule(delay);
      return this.status();
    })();
    return this.running;
  }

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
  async pause(ms = 0, by = "") {
    await this.locate();
    const until = ms > 0 ? this.clock.now() + ms : 0;
    await this.fs.writeFile(this.gitFile(PAUSE), JSON.stringify({ until, by, at: this.clock.now() }) + "\n");
    this.set({ state: "paused", paused: { until, by }, message: "Paused" });
  }
  async resume() {
    await this.locate();
    await this.fs.unlink(this.gitFile(PAUSE)).catch(() => {});
    this.set({ paused: null, state: "idle", message: "" });
    return this.sync("resume");
  }
  async locate() {
    if (!this.gitDir) this.gitDir = (await this.git.trimmed(["rev-parse", "--absolute-git-dir"])).replace(/\//g, nodePath.sep);
    return this.gitDir;
  }

  // One cycle; returns the delay until the next one.
  async cycle(reason) {
    try {
      const repo = await this.preflight();
      if (!repo) return this.state.state === "paused" ? this.settings.fetchMs : this.state.state === "waiting" ? 2000 : ERROR_RETRY;
      this.set({ state: "syncing", reason });
      await this.hooks.saveEditors?.();
      await this.commitLocal(repo);
      let pushes = 0, dirty = 0;
      for (;;) {
        await this.fetch(repo);
        let { ahead, behind } = await this.counts(repo);
        if (behind) {
          try { await this.integrate(repo, ahead); }
          catch (error) {
            // Text typed after the commit blocks the merge: commit it too and try again.
            if (classify(error.message) === "dirty" && dirty++ < 3) { await this.hooks.saveEditors?.(); await this.commitLocal(repo); continue; }
            throw error;
          }
          ({ ahead, behind } = await this.counts(repo));
        }
        this.set({ ahead, behind });
        if (!ahead) break;
        try { await this.git.run(["push", "--porcelain", repo.remote, `HEAD:refs/heads/${repo.remoteBranch}`], { timeout: 120000 }); break; }
        catch (error) {
          // Another member pushed first (or GitHub's ref lock raced): fetch, integrate and push again, never force.
          if (classify(error.message) === "rejected" && ++pushes < PUSH_TRIES) { await this.sleep(300 + Math.floor(this.clock.random() * 1200)); continue; }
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
    const paused = await this.pausedUntil();
    if (paused) { this.set({ state: "paused", paused, message: "Paused" }); return null; }
    if (this.state.paused) this.set({ paused: null });
    for (const [name, message] of STOPS) if (await this.exists(this.gitFile(name))) { this.set({ state: "blocked", message, detail: "" }); return null; }
    for (let wait = 0; await this.exists(this.gitFile("index.lock")); wait++) {
      if (wait >= 5) { this.set({ state: "waiting", message: "Waiting for another Git process", detail: "" }); return null; }
      await this.sleep(1000);
    }
    const branch = (await this.git.run(["symbolic-ref", "--short", "-q", "HEAD"], { ok: [0, 1] })).stdout.toString("utf8").trim();
    if (!branch) { this.set({ state: "blocked", message: "No branch is checked out", detail: "" }); return null; }
    const remote = (await this.git.run(["config", "--get", `branch.${branch}.remote`], { ok: [0, 1] })).stdout.toString("utf8").trim();
    const merge = (await this.git.run(["config", "--get", `branch.${branch}.merge`], { ok: [0, 1] })).stdout.toString("utf8").trim();
    if (!remote || remote === "." || !merge.startsWith("refs/heads/")) { this.set({ state: "blocked", message: "The branch has no upstream branch", detail: branch }); return null; }
    const remoteBranch = merge.slice("refs/heads/".length), tracking = `refs/remotes/${remote}/${remoteBranch}`;
    const repo = this.repo = { branch, remote, remoteBranch, tracking };
    this.set({ branch, upstream: `${remote}/${remoteBranch}` });
    if (await this.exists(this.gitFile("MERGE_HEAD"))) {
      // An interrupted Orbit Sync merge (Obsidian closed mid-cycle) is finished; anyone else's merge is left alone.
      if (!(await this.exists(this.gitFile(MARKER)))) { this.set({ state: "blocked", message: "A merge is in progress outside Orbit Sync. Finish or abort it, then sync again.", detail: "" }); return null; }
      await this.finishMerge();
    }
    return repo;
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
    const tracked = new Set(await this.git.fields(["ls-files", "-z"])), lower = new Map();
    for (const path of tracked) lower.set(path.toLowerCase(), path);
    const paths = [], skipped = [];
    for (const entry of entries) {
      if (UNMERGED.has(entry.x + entry.y)) continue;
      for (const path of [entry.path, entry.from].filter(Boolean)) {
        if (path.endsWith("/")) continue;
        const added = !tracked.has(path), deleted = entry.y === "D" || (entry.x === "D" && entry.y === " ");
        let reason = added ? invalidName(path) : "";
        if (!reason && added) {
          const other = lower.get(path.toLowerCase());
          if (other && other !== path) reason = "name differs from another file only in letter case";
          else lower.set(path.toLowerCase(), path);
        }
        if (!reason && !deleted) {
          try { if ((await this.fs.stat(this.workFile(path))).size > this.settings.maxBytes) reason = "larger than 50 MB"; } catch { /* Gone since status. */ }
        }
        if (reason) skipped.push({ path, reason }); else paths.push(path);
      }
    }
    this.set({ skipped });
    const unique = [...new Set(paths)], filtered = this.hooks.filterCommit ? await this.hooks.filterCommit(unique) : { stage: unique, revert: [] };
    const revert = (filtered?.revert || []).filter(path => tracked.has(path));
    if (revert.length) { await this.git.chunked(["checkout", "HEAD"], revert); await this.hooks.afterRevert?.(revert); }
    const stage = (filtered?.stage || []).filter(path => unique.includes(path));
    if (stage.length) await this.git.chunked(["add", "-A"], stage);
    const staged = await this.git.fields(["diff", "--cached", "--name-only", "-z"]);
    if (!staged.length) return 0;
    await this.git.run(["commit", "-q", "-m", commitTitle(new Date(this.clock.now()), staged.length)], { ok: [0, 1] });
    return staged.length;
  }

  // Fast-forward, or a merge computed in Git's object database (git merge-tree, Git 2.38+): conflicts are resolved in a
  // temporary index and only the finished merge commit reaches the working tree, through a fast-forward. Open notes never
  // see conflict markers, and Obsidian merges the new file into an editor that has unsaved text (verified on 1.14).
  // Older Git falls back to a classic merge in the working tree, resolved before the commit.
  async integrate(repo, ahead) {
    const before = await this.git.trimmed(["rev-parse", "HEAD"]);
    if (!ahead) await this.git.run(["merge", "--ff-only", "--quiet", repo.tracking]);
    else if (this.mergeTree !== false) {
      const merged = await this.mergeInMemory(repo, before);
      if (merged === null) { this.mergeTree = false; await this.mergeInTree(repo, before); }
      else { this.mergeTree = true; await this.git.run(["merge", "--ff-only", "--quiet", merged]); }
    } else await this.mergeInTree(repo, before);
    const changed = await this.git.fields(["diff", "--name-only", "-z", before, "HEAD"]);
    if (changed.length) {
      await this.hooks.afterIntegrate?.({ changed, before });
      if (changed.some(path => path.startsWith(`${this.settings.conflictFolder}/`))) this.hooks.onConflicts?.();
    }
    return changed;
  }
  // Returns the merge commit, or null when this Git has no `merge-tree --write-tree`.
  async mergeInMemory(repo, before) {
    const theirs = await this.git.trimmed(["rev-parse", repo.tracking]);
    const result = await this.git.run(["merge-tree", "--write-tree", "-z", "--no-messages", before, theirs], { ok: [0, 1, 128, 129] });
    if (result.code > 1) {
      if (/usage|unknown option|write-tree/i.test(result.stderr)) return null;
      throw new GitError(result.stderr.trim() || "git merge-tree failed", { code: result.code, stderr: result.stderr });
    }
    const fields = result.stdout.toString("utf8").split("\0"), tree = fields[0];
    const index = this.gitFile("orbit-sync-index"), env = { GIT_INDEX_FILE: index };
    await this.fs.unlink(index).catch(() => {});
    try {
      await this.git.run(["read-tree", tree], { env });
      const stages = new Map();
      for (const entry of fields.slice(1)) {
        if (!entry) break;
        this.addStage(stages, entry);
      }
      const mergeBase = (await this.git.run(["merge-base", before, theirs], { ok: [0, 1] })).stdout.toString("utf8").trim();
      await this.resolve({ stages, ours: before, theirs, mergeBase,
        read: async path => this.blobAt(`${tree}:${path}`),
        put: async (path, content, mode) => { const sha = await this.hashBlob(path, content); await this.git.run(["update-index", "--add", "--cacheinfo", `${fileMode(mode)},${sha},${path}`], { env }); },
        drop: async path => { await this.git.run(["update-index", "--force-remove", "--", path], { env }); } });
      const merged = await this.git.trimmed(["write-tree"], { env });
      const message = `Merge remote-tracking branch '${repo.remote}/${repo.remoteBranch}' into ${repo.branch}`;
      return await this.git.trimmed(["commit-tree", merged, "-p", before, "-p", theirs, "-m", message]);
    } finally { await this.fs.unlink(index).catch(() => {}); }
  }
  async mergeInTree(repo, before) {
    await this.fs.writeFile(this.gitFile(MARKER), JSON.stringify({ at: this.clock.now() }) + "\n");
    const result = await this.git.run(["merge", "--no-ff", "--no-commit", "--quiet", `${repo.remote}/${repo.remoteBranch}`], { ok: [0, 1, 128] });
    if (!(await this.exists(this.gitFile("MERGE_HEAD")))) {
      await this.fs.unlink(this.gitFile(MARKER)).catch(() => {});
      if (result.code) throw new GitError((result.stderr || result.stdout.toString("utf8")).trim() || "git merge failed", { code: result.code, stderr: result.stderr });
      return;
    }
    await this.finishMerge();
  }
  // Finishes a classic merge in the working tree (also one that Obsidian closing interrupted). Any failure aborts it, so the
  // repository is never left half merged.
  async finishMerge() {
    try {
      const stages = new Map();
      for (const entry of await this.git.fields(["ls-files", "-u", "-z"])) this.addStage(stages, entry);
      const ours = await this.git.trimmed(["rev-parse", "HEAD"]), theirs = await this.git.trimmed(["rev-parse", "MERGE_HEAD"]);
      const mergeBase = (await this.git.run(["merge-base", ours, theirs], { ok: [0, 1] })).stdout.toString("utf8").trim();
      await this.resolve({ stages, ours, theirs, mergeBase,
        read: async path => this.blobAt(`:0:${path}`),
        put: (path, content, mode) => this.writeBlob(path, content, mode),
        drop: async path => { await this.git.run(["rm", "-q", "-f", "--ignore-unmatch", "--", path]); } });
      const left = await this.git.fields(["ls-files", "-u", "-z"]);
      if (left.length) throw new Error("Unmerged paths remain after resolution.");
      await this.git.run(["commit", "-q", "--no-edit"]);
      await this.fs.unlink(this.gitFile(MARKER)).catch(() => {});
    } catch (error) {
      await this.git.run(["merge", "--abort"], { ok: [0, 1, 128] }).catch(() => {});
      await this.fs.unlink(this.gitFile(MARKER)).catch(() => {});
      throw error;
    }
  }
  addStage(stages, entry) {
    const match = /^(\d+) ([0-9a-f]+) (\d)\t([\s\S]+)$/.exec(entry);
    if (!match) return;
    const [, mode, sha, stage, path] = match;
    if (!stages.has(path)) stages.set(path, {});
    stages.get(path)[stage] = { mode, sha };
  }
  async blobAt(spec) { const result = await this.git.run(["cat-file", "blob", spec], { ok: [0, 128] }); return result.code === 0 ? result.stdout : null; }
  async hashBlob(path, content) { return (await this.git.text(["hash-object", "-w", "--stdin", `--path=${path}`], { input: content })).trim(); }
  // Resolves every conflicted path with merge.js, repairs JSON that Git merged line by line into invalid JSON, and adds the
  // conflict records. `put`, `drop` and `read` write to and read from the merge being built.
  async resolve({ stages, ours, theirs, mergeBase, read, put, drop }) {
    const members = (await this.hooks.members?.()) || [], records = [];
    const author = async (rev, path) => {
      const [email, name] = (await this.git.text(["log", "-1", "--format=%ae%x00%an", rev, "--", path], { ok: [0, 128] })).trim().split("\0");
      return loginOf(email, name, members);
    };
    const merge = async (path, base, mine, other, mode) => {
      const theirsLogin = await author(theirs, path), at = this.clock.now();
      const result = mergeFile({ path, base, ours: mine, theirs: other, theirsLogin, now: new Date(at) });
      if (result.content === null) await drop(path); else await put(path, result.content, mode);
      for (const copy of result.copies) await put(copy.path, copy.content, "100644");
      if (!result.conflicts.length) return;
      const oursLogin = await author(ours, path);
      for (const conflict of result.conflicts) {
        const record = { schema: 1, id: randomUUID(), path, kind: conflict.kind, at, line: conflict.line, from: conflict.from, to: conflict.to,
          quote: conflict.quote, prefix: conflict.prefix, suffix: conflict.suffix, base: conflict.base, ours: conflict.ours, theirs: conflict.theirs,
          oursLogin, theirsLogin, copyPath: conflict.copyPath || "" };
        if (conflict.pointer) record.pointer = conflict.pointer;
        // Long passages go to a copy of the other side's file; the record keeps the place, not the text.
        if (["quote", "base", "ours", "theirs"].some(key => capText(record[key]) === null) && other) {
          if (!record.copyPath) { record.copyPath = copyPath(path, theirsLogin, new Date(at)); await put(record.copyPath, other, "100644"); }
          for (const key of ["quote", "base", "ours", "theirs"]) record[key] = capText(record[key]) ?? "";
        }
        records.push(record);
      }
    };
    const blob = async entry => (entry ? (await this.git.run(["cat-file", "blob", entry.sha])).stdout : null);
    for (const [path, entry] of stages) await merge(path, await blob(entry[1]), await blob(entry[2]), await blob(entry[3]), (entry[2] || entry[3] || entry[1]).mode);
    if (mergeBase) {
      const changedHere = new Set(await this.git.fields(["diff", "--name-only", "-z", mergeBase, ours]));
      for (const path of await this.git.fields(["diff", "--name-only", "-z", mergeBase, theirs])) {
        if (!changedHere.has(path) || stages.has(path) || !["json", "canvas"].includes(extension(path))) continue;
        const merged = await read(path);
        if (merged === null) continue;
        try { JSON.parse(merged.toString("utf8")); continue; } catch { /* Redo it structurally below. */ }
        await merge(path, await this.blobAt(`${mergeBase}:${path}`), await this.blobAt(`${ours}:${path}`), await this.blobAt(`${theirs}:${path}`), "100644");
      }
    }
    for (const record of records) await put(`${this.settings.conflictFolder}/${record.id}.json`, Buffer.from(JSON.stringify(record, null, 2) + "\n", "utf8"), "100644");
    if (records.length) this.hooks.onConflicts?.(records);
    return records;
  }
  // Classic merge only: the blob goes into the index at stage 0 (clearing the conflict stages), then checkout-index writes
  // the working file with the repository's line-ending rules.
  async writeBlob(path, content, mode = "100644") {
    const sha = await this.hashBlob(path, content);
    await this.git.run(["update-index", "--add", "--cacheinfo", `${fileMode(mode)},${sha},${path}`]);
    await this.git.run(["checkout-index", "-f", "-q", "--", path]);
  }
}

module.exports = { SyncEngine, commitTitle, invalidName, parseStatus, loginOf, PAUSE };
