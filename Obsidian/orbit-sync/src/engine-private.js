"use strict";

// The private sort as the engine runs it (private-sort.js holds the pure rules): ignored files move into the vault's
// private folder at the end of a cycle. The methods run as methods of the engine (engine.js mixes this class in), so
// `this` is the SyncEngine.
const nodePath = require("node:path");
const { execFile } = require("node:child_process");
const { kindOf, isProtectedDir, hasEnvMarker, companionLocked, isZip, topLevelNames, destination, candidateFolders, topmost, nfc, pathKey, KEYNOTE_MIN_BYTES, MOVES_LOG, RETRY_MS: PRIVATE_RETRY_MS, RETRY_STEPS: PRIVATE_RETRY_STEPS } = require("./private-sort");

const EXTERNAL_LSOF_TIMEOUT_MS = 5000;
let cachedLsof = null;
function runLsof(args) {
  const candidates = cachedLsof ? [cachedLsof] : (process.platform === "darwin" ? ["/usr/sbin/lsof", "lsof"] : ["lsof"]);
  return new Promise(resolve => {
    const attempt = index => {
      const bin = candidates[index];
      if (!bin) return resolve("");
      execFile(bin, args, { timeout: EXTERNAL_LSOF_TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024 }, (error, stdout) => {
        if (error?.code === "ENOENT") return attempt(index + 1);
        cachedLsof = bin;
        resolve(typeof stdout === "string" ? stdout : String(stdout || ""));
      });
    };
    attempt(0);
  });
}

class PrivatePart {
  // Runs at the end of a cycle that synced, never a hot one, while protection.json names a private folder: at startup,
  // after a pull that deleted tracked paths, when the folder setting changes and on a manual sync. Files open in a tab
  // are tried again after PRIVATE_RETRY_MS; a run that failed waits longer each time (PRIVATE_RETRY_STEPS), and each kind
  // of failure reaches the diagnostics once per session. Never stops the cycle, except for a pause or a branch change.
  async sortPrivateStep(reason, repo = null) {
    const folder = await this.readPrivateNames();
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
    const dirCache = new Map(), markerCache = new Map();
    const listed = tops.length ? await this.listIgnored(tops, { dirCache, markerCache }) : [];
    const dirNames = async relDir => {
      const key = relDir || ".";
      if (dirCache.has(key)) return dirCache.get(key);
      let names = [];
      try {
        const entries = await this.fs.readdir(key === "." ? this.root : this.workFile(key), { withFileTypes: true });
        names = entries.map(entry => typeof entry === "string" ? entry : entry.name);
      } catch { names = []; }
      dirCache.set(key, names);
      return names;
    };
    const ancestorHasMarker = async relPath => {
      const parts = String(relPath).split("/");
      parts.pop();
      for (let i = 1; i <= parts.length; i += 1) {
        const dir = parts.slice(0, i).join("/"), key = pathKey(dir);
        if (!markerCache.has(key)) markerCache.set(key, hasEnvMarker(await dirNames(dir)));
        if (markerCache.get(key)) return true;
      }
      return false;
    };
    const kinds = new Map();
    for (const path of new Set(listed)) {
      let kind = kindOf(path);
      if (kind === "move" && await ancestorHasMarker(path)) kind = "stay";
      if (kind === "secret" && /\.key$/i.test(path) && await this.keynoteFile(path)) kind = "move";
      kinds.set(path, kind);
    }
    let open = new Set();
    try { open = new Set(((await this.hooks.openPaths?.()) || []).map(pathKey)); } catch { open = new Set(); }
    const isOpen = path => { const key = pathKey(path); return open.has(key) || [...open].some(item => item.startsWith(`${key}/`)); };
    const moved = [], errors = {}, planned = new Set(), candidates = [], plan = [];
    let waiting = 0, failed = 0;
    const fail = error => { failed += 1; const code = String(error?.code || "error").slice(0, 40); errors[code] = (errors[code] || 0) + 1; };
    const taken = async candidate => planned.has(pathKey(candidate)) || this.lexists(candidate);
    for (const [path, kind] of kinds) {
      if (kind !== "move") continue;
      if (isOpen(path)) { waiting += 1; continue; }
      const slash = path.lastIndexOf("/");
      const parentDir = slash >= 0 ? path.slice(0, slash) : ".";
      const baseName = slash >= 0 ? path.slice(slash + 1) : path;
      if (companionLocked(baseName, await dirNames(parentDir))) { waiting += 1; continue; }
      // A file on another volume (a share or a cloud drive mounted inside the vault) stays where it is: a move off that
      // volume would be a copy and a deletion there.
      let stat;
      try { stat = await this.fs.lstat(this.workFile(path)); } catch (error) { fail(error); continue; }
      if (stat.dev !== rootDevice) { kinds.set(path, "stay"); continue; }
      candidates.push(path);
    }
    const extOpen = candidates.length ? await this.externalOpenPaths(candidates) : new Set();
    for (const path of candidates) {
      if (extOpen.has(pathKey(path))) { waiting += 1; continue; }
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
      } catch (error) {
        if (error?.code === "EBUSY" || error?.code === "ETXTBSY" || (process.platform === "win32" && (error?.code === "EACCES" || error?.code === "EPERM"))) waiting += 1;
        else fail(error);
      }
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
  async listIgnored(tops, { dirCache = new Map(), markerCache = new Map() } = {}) {
    // Only the repository's own ignore rules count (.gitignore files and .git/info/exclude). An empty core.excludesFile
    // leaves out the member's global ignore file: --directory avoids walking inside large dependency/build trees.
    const listed = await this.git.fields(["-c", "core.excludesFile=", "ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--directory", "--", ...tops]);
    const results = [], seenDirs = new Set(), limit = 50000;
    for (const entry of listed) {
      if (!entry) continue;
      if (!entry.endsWith("/")) { results.push(entry); continue; }
      const dir = entry.slice(0, -1);
      if (isProtectedDir(dir)) { results.push(entry); continue; }
      await this.expandIgnoredDir(dir, { results, seenDirs, markerCache, dirCache, limit });
    }
    return results;
  }
  async expandIgnoredDir(rootDir, { results, seenDirs, markerCache, dirCache, limit }) {
    const queue = [rootDir], expandedFiles = [];
    while (queue.length && expandedFiles.length + results.length < limit) {
      const dir = queue.shift(), key = pathKey(dir);
      if (seenDirs.has(key)) continue;
      seenDirs.add(key);
      if (isProtectedDir(dir)) { results.push(`${dir}/`); continue; }
      let stat, entries;
      try {
        stat = await this.fs.lstat(this.workFile(dir));
        if (!stat.isDirectory() || stat.isSymbolicLink()) { results.push(dir); continue; }
        entries = await this.fs.readdir(this.workFile(dir), { withFileTypes: true });
      } catch { results.push(`${dir}/`); continue; }
      const names = entries.map(entry => typeof entry === "string" ? entry : entry.name);
      dirCache.set(dir, names);
      const envHit = hasEnvMarker(names);
      markerCache.set(key, envHit);
      if (envHit) { results.push(`${dir}/`); continue; }
      for (const entry of entries) {
        const name = typeof entry === "string" ? entry : entry.name;
        const childRel = `${dir}/${name}`;
        if (typeof entry !== "string" && entry.isSymbolicLink?.()) { results.push(childRel); continue; }
        const isDir = typeof entry !== "string" && entry.isDirectory?.();
        if (isDir) {
          if (name === "__pycache__" || name === ".private-originals" || (!name.startsWith(".") && !isProtectedDir(childRel))) queue.push(childRel);
          else results.push(`${childRel}/`);
        } else expandedFiles.push(childRel);
      }
    }
    if (queue.length) for (const dir of queue) results.push(`${dir}/`);
    const tracked = new Set();
    for (let i = 0; i < expandedFiles.length; i += 200) {
      const cached = await this.git.fields(["ls-files", "-z", "--cached", "--", ...expandedFiles.slice(i, i + 200)]);
      for (const path of cached) tracked.add(nfc(path));
    }
    for (const file of expandedFiles) if (!tracked.has(nfc(file))) results.push(file);
  }
  async externalOpenPaths(relPaths) {
    if (typeof this.hooks.externalOpenPaths === "function") {
      try { return new Set(((await this.hooks.externalOpenPaths(relPaths)) || []).map(pathKey)); } catch { return new Set(); }
    }
    if (process.platform === "win32" || !relPaths.length) return new Set();
    const absToRel = new Map();
    const absPaths = [];
    for (const rel of relPaths) {
      const workAbs = this.workFile(rel);
      absToRel.set(workAbs, rel);
      let real = workAbs;
      if (typeof this.fs.realpath === "function") { try { real = await this.fs.realpath(workAbs); } catch { real = workAbs; } }
      absToRel.set(real, rel);
      absPaths.push(real);
    }
    const openSet = new Set();
    for (let i = 0; i < absPaths.length; i += 80) {
      const stdout = await runLsof(["-w", "-n", "-P", "-F", "n", "--", ...absPaths.slice(i, i + 80)]);
      for (const line of stdout.split("\n")) {
        if (!line.startsWith("n")) continue;
        const rel = absToRel.get(line.slice(1));
        if (rel) openSet.add(pathKey(rel));
      }
    }
    return openSet;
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
      const result = await this.git.run(["-c", "core.excludesFile=", "check-ignore", "-z", "--stdin"], { input: list.map(path => `./${path}\0`).join(""), ok: [0, 1], literal: false });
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
      const result = await this.git.run(["-c", "core.excludesFile=", "check-ignore", "-q", "--", `./${path}`], { ok: [0, 1, 128], literal: false });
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
}

module.exports = { PrivatePart };
