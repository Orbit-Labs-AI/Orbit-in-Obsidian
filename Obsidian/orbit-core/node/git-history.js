"use strict";

// Read-only Git access: rev-parse, cat-file, merge-base, rev-list, log, diff, check-ignore and blame only.
// Revisions are validated hex SHAs (or HEAD); paths follow "--" or "<sha>:". Nothing here writes to the repository.
const childProcess = require("node:child_process");
const fs = require("node:fs");
const paths = require("node:path");
const { StringDecoder } = require("node:string_decoder");
const { loginFromEmail } = require("../runtime/login");
const { yieldTurn } = require("../runtime/schedule");

const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const MARK = "ORBIT-COMMIT";
const SMALL = 1048576, LARGE = 64 * 1048576, MAX_RANGES = 200;
const STORE_EXCLUDES = Object.freeze(["Collaboration/**", "collaboration/**"]);

// A spawned Git must read the vault repository, never one named by Obsidian's inherited environment.
const INHERITED = ["GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_NAMESPACE"];
function gitEnv() {
  const env = { ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0", GIT_NO_LAZY_FETCH: "1", LANG: "C" };
  for (const name of INHERITED) delete env[name];
  return env;
}

function revision(value, head = true) {
  if ((head && value === "HEAD") || (typeof value === "string" && SHA.test(value))) return value;
  throw new TypeError("Invalid Git revision.");
}

function repoPath(value) {
  if (typeof value !== "string" || !value || value.length > 4096 || /[\0\r\n]/.test(value) || value.startsWith("/")
    || value.split("/").some(part => !part || part === "." || part === "..")) throw new TypeError("Invalid repository path.");
  return value;
}

function excludePathspec(entry) {
  if (typeof entry !== "string" || !entry || entry.length > 4096 || /[\0\r\n]/.test(entry) || entry.startsWith("/")) {
    throw new TypeError("Invalid exclusion path.");
  }
  const clean = entry.replace(/\/+$/, "");
  if (!clean || clean.split("/").some(part => !part || part === "." || part === "..")) {
    throw new TypeError("Invalid exclusion path.");
  }
  return clean.includes("*") ? `:(exclude)${clean}` : `:(exclude,literal,icase)${clean}`;
}

function blobSpec(value) {
  const at = typeof value === "string" ? value.indexOf(":") : -1;
  if (at < 0) return revision(value, false);
  revision(value.slice(0, at)); repoPath(value.slice(at + 1)); return value;
}

const statusOf = letter => letter === "C" ? "A" : "ADMRT".includes(letter) ? letter : "";
const zero = sha => /^0+$/.test(sha) ? "" : sha;

function isSigpipe(error, stderr = "") {
  if (error?.signal === "SIGPIPE" || error?.code === "EPIPE" || error?.code === 141) return true;
  return Number.isInteger(error?.code) && error.code > 0 && /sigpipe|broken pipe/i.test(String(stderr || ""));
}

function gitFailure(command, error, stderr = "") {
  const detail = String(stderr || "").trim().split(/\r?\n/)[0].slice(0, 200);
  let reason;
  let timedOut = false;
  if (error?.code === "ENOENT") reason = "could not start Git";
  else if (error?.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") reason = "exceeded its output limit";
  else if (isSigpipe(error, stderr) && !error?.timedOut) reason = "ended early (SIGPIPE)";
  else if (error?.timedOut || error?.killed) { reason = "timed out"; timedOut = true; }
  else if (error?.signal) reason = `ended with signal ${error.signal}`;
  else reason = `failed${Number.isInteger(error?.code) ? ` with exit code ${error.code}` : ""}`;
  return Object.assign(new Error(`git ${command} ${reason}${detail ? `: ${detail}` : "."}`), {
    code: error?.code ?? null,
    signal: error?.signal ?? null,
    timedOut,
  });
}

const disposedError = () => Object.assign(new Error("The Git history reader was disposed."), { code: "ORBIT_GIT_DISPOSED" });
const unexpected = command => new Error(`Unexpected git ${command} output.`);

// -z output is positional: a header or status token is never confused with a path, whatever bytes the path holds.
function parseLog(text, details = false) {
  const tokens = text.split("\0"), commits = []; let current = null;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i].replace(/^\n+/, "");
    if (!token) continue;
    if (token === MARK) {
      const [sha, email = "", time = "", parents = "", message = ""] = tokens.slice(i + 1, i + (details ? 6 : 4)); i += details ? 5 : 3;
      if (!SHA.test(sha || "")) throw unexpected("log");
      current = { sha, email, login: loginFromEmail(email), at: /^\d+$/.test(time) ? Number(time) * 1000 : 0, paths: [] };
      if (details) Object.assign(current, { parents: parents.split(" ").filter(parent => SHA.test(parent)), message: String(message).slice(0, 65536) });
      commits.push(current); continue;
    }
    const match = /^([ACDMRTUXB])\d*$/.exec(token), two = match && "RC".includes(match[1]);
    const first = tokens[++i], second = two ? tokens[++i] : "";
    if (!match || !current || !first || second === undefined || (two && !second)) throw unexpected("log");
    const status = statusOf(match[1]);
    if (status) current.paths.push({ status, path: two ? second : first, oldPath: status === "A" ? "" : first });
  }
  return commits;
}

function parseFileLog(text) {
  const tokens = text.split("\0"), commits = [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i].replace(/^\n+/, "");
    if (token === MARK) {
      const [sha, email = "", time = "", subject = "", body = ""] = tokens.slice(i + 1, i + 6); i += 5;
      if (!SHA.test(sha || "")) throw unexpected("log");
      commits.push({ sha, email, login: loginFromEmail(email), at: /^\d+$/.test(time) ? Number(time) * 1000 : 0, subject: subject.trim(),
        assisted: /^Assisted-by:/mi.test(body), path: "", oldPath: "" });
      continue;
    }
    const match = /^([ACDMRT])\d*$/.exec(token), current = commits.at(-1);
    if (!match || !current) continue;
    const two = "RC".includes(match[1]), first = tokens[++i] || "", second = two ? tokens[++i] || "" : "";
    if (!current.path) { current.path = two ? second : first; current.oldPath = two ? first : ""; }
  }
  return commits;
}

function parseNumstat(text) {
  const tokens = text.split("\0"), counts = new Map(); let sha = "";
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i].replace(/^\n+/, "");
    if (token === MARK) { sha = tokens[++i] || ""; continue; }
    const match = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(token);
    if (!match || !SHA.test(sha)) continue;
    if (!match[3]) i += 2;
    if (!counts.has(sha)) counts.set(sha, { added: match[1] === "-" ? 0 : Number(match[1]), removed: match[2] === "-" ? 0 : Number(match[2]) });
  }
  return counts;
}

function parseRaw(text) {
  const tokens = text.split("\0"), changes = [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i].replace(/^\n+/, "");
    if (!token) continue;
    const match = /^:(\d{6}) (\d{6}) ([0-9a-f]{40,64}) ([0-9a-f]{40,64}) ([ACDMRTUXB])\d*$/.exec(token), two = match && "RC".includes(match[5]);
    const first = tokens[++i], second = two ? tokens[++i] : "";
    if (!match || !first || second === undefined || (two && !second)) throw unexpected("diff");
    const status = statusOf(match[5]);
    if (!status) continue;
    const copy = match[5] === "C";
    changes.push({ status, path: two ? second : first, oldPath: status === "A" ? "" : first, oldMode: copy ? "000000" : match[1], newMode: match[2],
      oldBlob: copy ? "" : zero(match[3]), newBlob: zero(match[4]) });
  }
  return changes;
}

const RENAME_LIMIT = 4000;
const EMPTY_BLOBS = new Set(["e69de29bb2d1d6434b8b29ae775ad8c2e48c5391", "473a0f4c3be8a93681a267e3b1e9a7dcda1185436fe141f7749120a303721813"]);
const PASTE_MS = 3600000;

function parseRawLog(text) {
  const tokens = text.split("\0"), commits = []; let current = null;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i].replace(/^\n+/, "");
    if (!token) continue;
    if (token === MARK) {
      const [sha, email = "", time = ""] = tokens.slice(i + 1, i + 4); i += 3;
      if (!SHA.test(sha || "")) throw unexpected("log");
      current = { sha, email, login: loginFromEmail(email), at: /^\d+$/.test(time) ? Number(time) * 1000 : 0, changes: [] };
      commits.push(current); continue;
    }
    const match = /^:(\d{6}) (\d{6}) ([0-9a-f]{40,64}) ([0-9a-f]{40,64}) ([ACDMRTUXB])\d*$/.exec(token), two = match && "RC".includes(match[5]);
    const first = tokens[++i], second = two ? tokens[++i] : "";
    if (!match || !current || !first || second === undefined || (two && !second)) throw unexpected("log");
    const letter = match[5] === "C" ? "A" : match[5];
    if (!"ADR".includes(letter)) continue;
    current.changes.push({ status: letter, path: two ? second : first, oldPath: letter === "A" ? "" : first,
      oldBlob: letter === "A" ? "" : zero(match[3]), newBlob: letter === "D" ? "" : zero(match[4]) });
  }
  return commits;
}

function movesOf(commits) {
  const moves = [], open = new Map();
  commits.forEach((commit, index) => {
    const added = new Map(), deleted = new Map();
    for (const change of commit.changes) {
      if (change.status === "R" && change.oldPath && change.path && change.oldPath !== change.path) {
        moves.push({ sha: commit.sha, login: commit.login, email: commit.email, at: commit.at, from: change.oldPath, to: change.path });
      } else if (change.status === "A" && change.newBlob && !EMPTY_BLOBS.has(change.newBlob)) added.set(change.newBlob, [...(added.get(change.newBlob) || []), change.path]);
      else if (change.status === "D" && change.oldBlob && !EMPTY_BLOBS.has(change.oldBlob)) deleted.set(change.oldBlob, [...(deleted.get(change.oldBlob) || []), change.oldPath]);
    }
    for (const [blob, found] of added) {
      const here = deleted.get(blob) || [], earlier = (open.get(blob) || []).filter(item => item.login && item.login === commit.login && commit.at - item.at <= PASTE_MS && commit.at >= item.at - 60000);
      let from = "";
      if (here.length === 1 && found.length === 1) { from = here[0]; deleted.delete(blob); }
      else if (!here.length && earlier.length === 1 && found.length === 1) { from = earlier[0].path; open.set(blob, open.get(blob).filter(item => item !== earlier[0])); }
      if (from && from !== found[0]) moves.push({ sha: commit.sha, login: commit.login, email: commit.email, at: commit.at, from, to: found[0], inferred: true });
    }
    for (const [blob, found] of deleted) if (found.length === 1) open.set(blob, [...(open.get(blob) || []), { path: found[0], login: commit.login, at: commit.at, index }]);
    if (index % 200 === 0) for (const [blob, items] of open) { const kept = items.filter(item => commit.at - item.at <= PASTE_MS); if (kept.length) open.set(blob, kept); else open.delete(blob); }
  });
  return moves;
}

// ---- Statistics reads & streaming ----
const MARKDOWN = ":(glob,icase)**/*.md";
const PATCH_LINES = 20000, PATCH_LINE = 20000, PATCH_QUEUE = 4 * 1048576, PATCH_HEADER = 1048576, PATCH_SLICE = 16;

function windowArgs(since, until) {
  const args = [];
  if (Number.isSafeInteger(since) && since > 0) args.push(`--since=${Math.floor(since / 1000)}`);
  if (Number.isSafeInteger(until) && until > 0) args.push(`--until=${Math.ceil(until / 1000)}`);
  return args;
}

function unquote(text) {
  if (!text.startsWith("\"")) return text;
  const bytes = [], simple = { a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13 };
  for (let i = 1; i < text.length; i++) {
    const char = text[i];
    if (char === "\"") break;
    if (char !== "\\") { const point = text.codePointAt(i); for (const byte of Buffer.from(String.fromCodePoint(point), "utf8")) bytes.push(byte); if (point > 0xffff) i++; continue; }
    const next = text[++i];
    if (/[0-7]/.test(next || "")) { const digits = /^[0-7]{1,3}/.exec(text.slice(i))[0]; bytes.push(parseInt(digits, 8) & 255); i += digits.length - 1; }
    else if (next !== undefined) bytes.push(Object.hasOwn(simple, next) ? simple[next] : next.charCodeAt(0) & 255);
  }
  return Buffer.from(bytes).toString("utf8");
}

function headerPath(rest, prefix) {
  const value = unquote(rest.replace(/\t$/, ""));
  if (value === "/dev/null") return null;
  return value.startsWith(prefix) ? value.slice(prefix.length) : value;
}

function diffGitPath(rest) {
  if (rest.startsWith("\"")) { const match = /^("(?:[^"\\]|\\.)*")\s+("(?:[^"\\]|\\.)*"|\S.*)$/.exec(rest); return match ? headerPath(match[2], "b/") || "" : ""; }
  const size = (rest.length - 5) / 2;
  if (!Number.isInteger(size) || size < 1 || !rest.startsWith("a/")) return "";
  const first = rest.slice(2, 2 + size), second = rest.slice(5 + size);
  return rest.slice(2 + size, 5 + size) === " b/" && first === second ? first : "";
}

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

// Cross-bundle shared logger and HEAD commit ring cache registry.
const SHARED_HEAD_KEY = Symbol.for("orbit.gitHistory.headCache");
const HEAD_RING_LIMIT = 16;

function sharedHeadRegistry() {
  return (globalThis[SHARED_HEAD_KEY] ||= new Map());
}

let gitLogger = null;
function useGitLogger(logger) { gitLogger = logger || null; }

class GitHistory {
  constructor({ root, gitPath = "git", execFile = childProcess.execFile, spawn = childProcess.spawn, timeout = 15000, maxBlob = 1048576, logger = gitLogger, remember = false, shareCache = true } = {}) {
    this.root = root; this.gitPath = gitPath; this.execFile = execFile; this.spawn = spawn; this.logger = logger;
    this.timeout = Number.isSafeInteger(timeout) && timeout > 0 ? timeout : 15000;
    this.maxBlob = Number.isSafeInteger(maxBlob) && maxBlob >= 0 ? maxBlob : 1048576;
    this.children = new Set(); this.disposed = false;
    this.answers = remember ? new Map() : null;
    this.shareCache = Boolean(shareCache && execFile === childProcess.execFile && spawn === childProcess.spawn);
    this._resolvedRoot = null;
  }

  _rootKey() {
    if (this._resolvedRoot) return this._resolvedRoot;
    try { this._resolvedRoot = fs.realpathSync(paths.resolve(this.root)); } catch { this._resolvedRoot = paths.resolve(String(this.root || "")); }
    return this._resolvedRoot;
  }

  _repoBucket() {
    if (!this.shareCache) return null;
    const reg = sharedHeadRegistry();
    const key = this._rootKey();
    let bucket = reg.get(key);
    if (!bucket) {
      if (reg.size >= 32) reg.clear();
      bucket = { head: null, headAt: 0, ring: new Map(), inflight: new Map() };
      reg.set(key, bucket);
    }
    return bucket;
  }

  async _withHeadRing(kind, headArg, paramsKey, produce) {
    const bucket = this._repoBucket();
    if (!bucket) return produce();
    const sha = SHA.test(headArg || "") ? headArg : await this.head();
    if (!sha) return produce();
    if (bucket.head !== sha) {
      bucket.head = sha;
      bucket.ring.clear();
    }
    const cacheKey = `${kind}\0${sha}\0${paramsKey}`;
    if (bucket.ring.has(cacheKey)) {
      const value = bucket.ring.get(cacheKey);
      bucket.ring.delete(cacheKey);
      bucket.ring.set(cacheKey, value);
      return value;
    }
    if (bucket.inflight.has(cacheKey)) return bucket.inflight.get(cacheKey);
    const pending = (async () => {
      const result = await produce();
      if (!this.disposed && bucket.head === sha) {
        if (bucket.ring.size >= HEAD_RING_LIMIT) {
          const oldest = bucket.ring.keys().next().value;
          if (oldest !== undefined) bucket.ring.delete(oldest);
        }
        bucket.ring.set(cacheKey, result);
      }
      return result;
    })();
    bucket.inflight.set(cacheKey, pending);
    try { return await pending; }
    finally { bucket.inflight.delete(cacheKey); }
  }

  async remembered(name, a, b, ask) {
    if (!this.answers || !SHA.test(a || "") || !SHA.test(b || "")) return ask();
    const key = `${name}\0${a}\0${b}`;
    if (this.answers.has(key)) return this.answers.get(key);
    const answer = await ask();
    if (this.answers.size >= 512) this.answers.clear();
    this.answers.set(key, answer);
    return answer;
  }

  ready() {
    if (this.disposed) throw disposedError();
    if (typeof this.root !== "string" || !paths.isAbsolute(this.root)) throw new TypeError("The Git history root must be an absolute vault path.");
    if (typeof this.gitPath !== "string" || !this.gitPath.trim() || /[\0\r\n]/.test(this.gitPath)) throw new TypeError("Invalid Git binary.");
  }

  argv(args) { return ["-C", this.root, "-c", "core.quotepath=off", ...args]; }

  run(args, { maxBuffer = SMALL, codes = [] } = {}) {
    return new Promise((resolve, reject) => {
      try { this.ready(); } catch (error) { reject(error); return; }
      let child = null;
      const started = Date.now();
      const done = (error, stdout, stderr) => {
        if (child) this.children.delete(child);
        if (this.logger) {
          this.logger.perf?.(`git.${args[0]}`, Date.now() - started);
          if (error && !(Number.isInteger(error.code) && codes.includes(error.code)) && !this.disposed) {
            this.logger.warn?.("git.failed", { command: args[0], code: error.code ?? null, signal: error.signal ?? null });
          }
        }
        if (this.disposed) return reject(disposedError());
        const output = Buffer.isBuffer(stdout) ? stdout : Buffer.from(String(stdout ?? ""));
        if (!error) return resolve({ code: 0, stdout: output });
        if (Number.isInteger(error.code) && codes.includes(error.code)) return resolve({ code: error.code, stdout: output });
        reject(gitFailure(args[0], error, stderr));
      };
      try { child = this.execFile(this.gitPath, this.argv(args), { encoding: "buffer", env: gitEnv(), maxBuffer, timeout: this.timeout, windowsHide: true }, done); }
      catch (error) { reject(gitFailure(args[0], error)); return; }
      if (child && !this.disposed) this.children.add(child);
    });
  }

  async available() {
    this.ready();
    try {
      const top = (await this.run(["rev-parse", "--show-toplevel"])).stdout.toString("utf8").trim();
      if (!top || fs.realpathSync(paths.resolve(top)) !== fs.realpathSync(paths.resolve(this.root))) return false;
      return Boolean(await this.head());
    } catch (error) { if (this.disposed) throw error; return false; }
  }

  async _readLooseHead() {
    if (this.run !== GitHistory.prototype.run || this.execFile !== childProcess.execFile || this.spawn !== childProcess.spawn) return null;
    if (typeof this.root !== "string" || !paths.isAbsolute(this.root)) return null;
    const gitDir = paths.join(this.root, ".git");
    try {
      const st = await fs.promises.stat(gitDir);
      if (!st.isDirectory()) return null;
      const headRaw = (await fs.promises.readFile(paths.join(gitDir, "HEAD"), "utf8")).trim();
      if (SHA.test(headRaw)) return headRaw;
      const refMatch = /^ref:\s*(refs\/[^\0\r\n]+)$/.exec(headRaw);
      const ref = refMatch ? refMatch[1] : null;
      if (!ref || ref.includes("..") || ref.includes("\\") || ref.startsWith("/") || ref.endsWith("/") || /\/\.invalid$/.test(ref)) {
        return null;
      }
      const refRaw = (await fs.promises.readFile(paths.join(gitDir, ...ref.split("/")), "utf8")).trim();
      return SHA.test(refRaw) ? refRaw : null;
    } catch {
      return null;
    }
  }

  async head() {
    const bucket = this._repoBucket();
    let resolved = await this._readLooseHead();
    if (!resolved) {
      const { code, stdout } = await this.run(["rev-parse", "--verify", "--quiet", "HEAD^{commit}"], { codes: [1] });
      const sha = code ? "" : stdout.toString("utf8").trim();
      resolved = SHA.test(sha) ? sha : null;
    }
    if (bucket) {
      if (resolved) {
        if (bucket.head && bucket.head !== resolved) bucket.ring.clear();
        bucket.head = resolved;
        bucket.headAt = Date.now();
      } else if (bucket.head) {
        bucket.head = null;
        bucket.headAt = 0;
        bucket.ring.clear();
      }
    }
    return resolved;
  }

  invalidateCache() {
    const bucket = this._repoBucket();
    if (bucket) { bucket.headAt = 0; bucket.ring.clear(); }
  }

  async exists(sha) {
    return (await this.run(["rev-parse", "--verify", "--quiet", `${revision(sha, false)}^{commit}`], { codes: [1] })).code === 0;
  }

  async isAncestor(a, b) {
    return this.remembered("isAncestor", a, b, async () => (await this.run(["merge-base", "--is-ancestor", revision(a), revision(b)], { codes: [1] })).code === 0);
  }

  async mergeBase(a, b) {
    return this.remembered("mergeBase", a, b, async () => {
      const { code, stdout } = await this.run(["merge-base", revision(a), revision(b)], { codes: [1] });
      const sha = code ? "" : stdout.toString("utf8").trim().split("\n")[0];
      return SHA.test(sha) ? sha : null;
    });
  }

  async log(base, head, { details = false, paths: only = [] } = {}) {
    const format = details ? `--format=%x00${MARK}%x00%H%x00%aE%x00%at%x00%P%x00%B` : `--format=%x00${MARK}%x00%H%x00%aE%x00%at`;
    const limit = [...new Set(Array.from(only || [], repoPath))].map(path => `:(literal)${path}`);
    const { stdout } = await this.run(["log", "--no-merges", "--topo-order", "--reverse", "--name-status", "-z", "-M", "--no-color", "--no-show-signature",
      format, `${revision(base)}..${revision(head)}`, "--", ...limit], { maxBuffer: LARGE });
    return parseLog(stdout.toString("utf8"), details);
  }

  async markdownLog({ base = null, head = "HEAD", since = 0, max = 2000 } = {}) {
    const count = Number.isSafeInteger(max) && max > 0 ? Math.min(max, 20000) : 2000;
    const rev = revision(head), from = base ? revision(base) : "";
    return this._withHeadRing("markdownLog", rev, `${from}\0${since}\0${count}`, async () => {
      const range = from ? `${from}..${rev}` : rev;
      const after = Number.isSafeInteger(since) && since > 0 ? [`--since=${Math.floor(since / 1000)}`] : [];
      const { stdout } = await this.run(["log", "--no-merges", "--name-status", "-z", "-M", "--no-color", "--no-show-signature", `-n${count + 1}`,
        `--format=%x00${MARK}%x00%H%x00%aE%x00%at%x00%P%x00`, ...after, range, "--", MARKDOWN], { maxBuffer: LARGE });
      const commits = parseLog(stdout.toString("utf8"), true), more = commits.length > count;
      return { commits: commits.slice(0, count).reverse(), more };
    });
  }

  async graph(base, head) {
    const { stdout } = await this.run(["rev-list", "--parents", "--topo-order", `${revision(base, false)}..${revision(head, false)}`, "--"], { maxBuffer: LARGE });
    const graph = new Map();
    for (const line of stdout.toString("utf8").split("\n")) {
      const [sha, ...parents] = line.trim().split(" ");
      if (SHA.test(sha || "")) graph.set(sha, parents.filter(parent => SHA.test(parent)));
    }
    return graph;
  }

  async pathHistory(path) { return (await this.histories(repoPath(path))).get(path) || []; }

  async folderHistory(folder) {
    const spec = repoPath(folder), prefix = `${spec}/`, found = new Map();
    for (const [path, list] of await this.histories(spec)) if (path.startsWith(prefix)) found.set(path, list);
    return found;
  }

  async histories(spec) {
    return this._withHeadRing("histories", "HEAD", spec, async () => {
      const format = `--format=%x00${MARK}%x00%H%x00%aE%x00%at`, found = new Map();
      const add = (path, entry) => { if (!found.has(path)) found.set(path, []); found.get(path).push(entry); };
      const [plain, merges] = await Promise.all([
        this.run(["log", "--no-merges", "--full-history", "--reverse", "--name-status", "-z", "--no-renames", "--no-color", "--no-show-signature", format, "HEAD", "--", `:(literal)${spec}`], { maxBuffer: LARGE }),
        this.run(["log", "--merges", "--full-history", "--reverse", "--cc", "--name-only", "-z", "--no-renames", "--no-color", "--no-show-signature", format, "HEAD", "--", `:(literal)${spec}`], { maxBuffer: LARGE }),
      ]);
      for (const commit of parseLog(plain.stdout.toString("utf8"))) {
        for (const entry of commit.paths) add(entry.path, { sha: commit.sha, email: commit.email, login: commit.login, at: commit.at, status: entry.status || "" });
      }
      const tokens = merges.stdout.toString("utf8").split("\0");
      for (let i = 0; i < tokens.length; i++) {
        if (tokens[i].replace(/^\n+/, "") !== MARK) continue;
        const [sha, email = "", time = ""] = tokens.slice(i + 1, i + 4); i += 3;
        if (!SHA.test(sha || "")) throw unexpected("log");
        const changed = new Set();
        while (i + 1 < tokens.length && tokens[i + 1].replace(/^\n+/, "") !== MARK) { const name = tokens[i + 1].replace(/^\n+/, ""); if (name) changed.add(name); i++; }
        for (const path of changed) add(path, { sha, email, login: loginFromEmail(email), at: /^\d+$/.test(time) ? Number(time) * 1000 : 0, status: "merge" });
      }
      for (const list of found.values()) list.sort((a, b) => a.at - b.at);
      return found;
    });
  }

  async changes(base, head) {
    const from = base ? revision(base) : "", to = revision(head);
    return this._withHeadRing("changes", to, from, async () => {
      const range = from ? `${from}..${to}` : to;
      const { stdout } = await this.run(["log", "--no-merges", "--topo-order", "--reverse", "--diff-filter=ADR", "-M", `-l${RENAME_LIMIT}`, "--raw", "--no-abbrev", "-z",
        "--no-color", "--no-show-signature", `--format=%x00${MARK}%x00%H%x00%aE%x00%at`, range, "--"], { maxBuffer: 4 * LARGE });
      return parseRawLog(stdout.toString("utf8"));
    });
  }

  async renames(base, head) { return movesOf(await this.changes(base, head)); }

  async upstream() {
    const { code, stdout } = await this.run(["rev-parse", "--verify", "--quiet", "@{upstream}^{commit}"], { codes: [1, 128] });
    const sha = code ? "" : stdout.toString("utf8").trim();
    return SHA.test(sha) ? sha : null;
  }

  async reachable(base, head) {
    const range = base ? `${revision(base)}..${revision(head)}` : revision(head);
    const { stdout } = await this.run(["rev-list", "--no-merges", range, "--"], { maxBuffer: LARGE });
    return new Set(stdout.toString("utf8").split("\n").map(line => line.trim()).filter(sha => SHA.test(sha)));
  }

  async commitBefore(head, atMs) {
    if (!Number.isSafeInteger(atMs) || atMs < 0) throw new TypeError("Invalid time.");
    const { stdout } = await this.run(["log", "-1", "--first-parent", "--no-color", "--no-show-signature", `--before=${Math.floor(atMs / 1000)}`, "--format=%H", revision(head), "--"]);
    const sha = stdout.toString("utf8").trim();
    return SHA.test(sha) ? sha : null;
  }

  async rootOf(head) {
    const { stdout } = await this.run(["log", "--first-parent", "--max-parents=0", "--no-color", "--no-show-signature", "--format=%H", revision(head), "--"]);
    const sha = stdout.toString("utf8").trim().split("\n").at(-1);
    return SHA.test(sha || "") ? sha : null;
  }

  async fileLog(path, limit = 60) {
    const file = repoPath(path), count = Number.isSafeInteger(limit) ? Math.min(200, Math.max(1, limit)) : 60;
    const common = ["log", "--follow", `-n${count}`, "-M", "-z", "--no-color", "--no-show-signature"];
    const [names, stats] = await Promise.all([
      this.run([...common, "--name-status", `--format=%x00${MARK}%x00%H%x00%aE%x00%at%x00%s%x00%b`, "--", file], { maxBuffer: LARGE }),
      this.run([...common, "--numstat", `--format=%x00${MARK}%x00%H`, "--", file], { maxBuffer: LARGE }),
    ]);
    const commits = parseFileLog(names.stdout.toString("utf8")), counts = parseNumstat(stats.stdout.toString("utf8"));
    for (const commit of commits) Object.assign(commit, counts.get(commit.sha) || { added: 0, removed: 0 });
    return commits;
  }

  async noteLog(path, limit = 200) {
    const file = repoPath(path), count = Number.isSafeInteger(limit) ? Math.min(500, Math.max(1, limit)) : 200;
    return this._withHeadRing("noteLog", "HEAD", `${file}\0${count}`, async () => {
      const { stdout } = await this.run(["log", "--follow", "--no-merges", `-n${count}`, "-M", "--name-status", "-z", "--no-color", "--no-show-signature",
        `--format=%x00${MARK}%x00%H%x00%aE%x00%at%x00%P%x00%B`, "HEAD", "--", file], { maxBuffer: LARGE });
      return parseLog(stdout.toString("utf8"), true).reverse();
    });
  }

  async diff(base, head, only = []) {
    const list = [...new Set(Array.from(only || [], repoPath))];
    const { stdout } = await this.run(["diff", "--raw", "--no-abbrev", "-z", "-M", "--no-ext-diff", "--no-textconv", "--no-color", revision(base), revision(head), "--", ...list.map(path => `:(literal)${path}`)], { maxBuffer: LARGE });
    return parseRaw(stdout.toString("utf8"));
  }

  async ancestry(base, head) {
    const from = revision(base, false), to = revision(head, false);
    const { stdout } = await this.run(["log", "--ancestry-path", "--topo-order", "-z", "--no-color", "--no-show-signature", "--format=%H %P", `${from}..${to}`, "--"], { maxBuffer: LARGE });
    const parents = new Map();
    for (const entry of stdout.toString("utf8").split("\0")) {
      const [sha, ...rest] = entry.trim().split(" ");
      if (SHA.test(sha || "")) parents.set(sha, rest.filter(parent => SHA.test(parent)));
    }
    const chain = [], seen = new Set(); let current = to;
    while (current && current !== from && parents.has(current) && !seen.has(current)) {
      seen.add(current); chain.push(current);
      current = parents.get(current).find(parent => parent === from || parents.has(parent));
    }
    return current === from ? chain.reverse() : [];
  }

  blobs(specs, { check = false } = {}) {
    return new Promise((resolve, reject) => {
      let list;
      try { this.ready(); list = [...new Set(Array.from(specs || [], blobSpec))]; } catch (error) { reject(error); return; }
      const results = new Map();
      if (!list.length) { resolve(results); return; }
      let child;
      try { child = this.spawn(this.gitPath, this.argv(["cat-file", check ? "--batch-check" : "--batch", "--buffer"]), { env: gitEnv(), windowsHide: true, stdio: ["pipe", "pipe", "pipe"] }); }
      catch (error) { reject(gitFailure("cat-file", error)); return; }
      this.children.add(child);
      let index = 0, pending = null, body = null, stderr = "", settled = false, timer = null;
      const finish = error => {
        if (settled) return; settled = true; clearTimeout(timer); this.children.delete(child);
        if (error) { try { child.kill(); } catch { /* Already exited. */ } reject(error); } else resolve(results);
      };
      const arm = () => { clearTimeout(timer); timer = setTimeout(() => finish(gitFailure("cat-file", { timedOut: true, killed: true }, stderr)), this.timeout); };
      const close = () => {
        const { spec, type, size, keep, parts } = body; body = null; index++;
        results.set(spec, type !== "blob" ? { missing: true } : keep ? { text: Buffer.concat(parts).subarray(0, size).toString("utf8") } : { tooLarge: true, size });
      };
      const take = chunk => {
        const data = pending ? Buffer.concat([pending, chunk]) : chunk; pending = null;
        let at = 0;
        while (at < data.length) {
          if (body) {
            const count = Math.min(body.remaining, data.length - at);
            if (body.keep) body.parts.push(data.subarray(at, at + count));
            body.remaining -= count; at += count;
            if (!body.remaining) close();
            continue;
          }
          const newline = data.indexOf(10, at);
          if (newline < 0) { pending = data.subarray(at); if (pending.length > 65536) throw unexpected("cat-file"); return; }
          const header = data.toString("utf8", at, newline); at = newline + 1;
          if (index >= list.length) throw unexpected("cat-file");
          const spec = list[index];
          if (/ (?:missing|ambiguous)$/.test(header)) { results.set(spec, { missing: true }); index++; continue; }
          const match = /^(?:[0-9a-f]{40}|[0-9a-f]{64}) (\S+) (\d+)$/.exec(header);
          if (!match) throw unexpected("cat-file");
          const type = match[1], size = Number(match[2]);
          if (check) { results.set(spec, type === "blob" ? { present: true, size } : { missing: true }); index++; continue; }
          body = { spec, type, size, remaining: size + 1, keep: type === "blob" && size <= this.maxBlob, parts: [] };
        }
      };
      child.stdout.on("data", chunk => { if (settled) return; arm(); try { take(chunk); } catch (error) { finish(error); } });
      child.stderr?.on("data", chunk => { if (stderr.length < 4096) stderr += chunk.toString("utf8"); });
      child.on("error", error => finish(gitFailure("cat-file", error, stderr)));
      child.on("close", (code, signal) => {
        if (this.disposed) finish(disposedError());
        else if (index < list.length || body) finish(gitFailure("cat-file", { code: Number.isInteger(code) && code ? code : null, signal: signal || null }, stderr));
        else finish();
      });
      child.stdin.on("error", () => { /* Reported by close. */ });
      arm(); child.stdin.end(`${list.join("\n")}\n`);
    });
  }

  // ---- Statistics reads ----
  async dayIndex({ since = 0, until = 0, head = "HEAD", exclude = STORE_EXCLUDES } = {}) {
    const rev = revision(head);
    const skip = [...new Set(Array.from(exclude || [], excludePathspec))];
    return this._withHeadRing("dayIndex", rev, `${since}\0${until}\0${skip.join(",")}`, async () => {
      const { stdout } = await this.run(["log", "--no-merges", "--full-history", "--no-color", "--no-show-signature", "--format=%H %at", ...windowArgs(since, until), rev, "--", MARKDOWN, ...skip], { maxBuffer: LARGE });
      const out = [];
      for (const line of stdout.toString("utf8").split("\n")) {
        const match = /^([0-9a-f]{40}|[0-9a-f]{64}) (\d+)$/.exec(line.trim());
        if (match) out.push({ sha: match[1], at: Number(match[2]) * 1000 });
      }
      return out;
    });
  }

  patchLog({ since = 0, until = 0, head = "HEAD", commits = null, exclude = STORE_EXCLUDES } = {}, onCommit) {
    return new Promise((resolve, reject) => {
      let args, child, listed = null;
      try {
        this.ready();
        if (typeof onCommit !== "function") throw new TypeError("patchLog needs a callback.");
        if (commits !== null) listed = [...new Set(Array.from(commits || [], sha => revision(sha, false)))];
        const skip = [...new Set(Array.from(exclude || [], excludePathspec))];
        const flags = ["-p", "-U0", "-M", `-l${RENAME_LIMIT}`, "--full-index", "--no-merges", "--no-color", "--no-ext-diff", "--no-textconv", "--no-show-signature", "--src-prefix=a/", "--dst-prefix=b/",
          `--format=%x00${MARK}%x00%H%x00%aE%x00%at%x00%B%x00`];
        args = this.argv(listed ? ["log", "--no-walk", "--stdin", ...flags, "--", MARKDOWN, ...skip] : ["log", ...flags, "--full-history", ...windowArgs(since, until), revision(head), "--", MARKDOWN, ...skip]);
      } catch (error) { reject(error); return; }
      if (listed && !listed.length) { resolve({ commits: 0 }); return; }
      try { child = this.spawn(this.gitPath, args, { env: gitEnv(), windowsHide: true, stdio: [listed ? "pipe" : "ignore", "pipe", "pipe"] }); }
      catch (error) { reject(gitFailure("log", error)); return; }
      this.children.add(child);
      if (listed) { child.stdin.on("error", () => { /* Reported by close. */ }); child.stdin.end(`${listed.join("\n")}\n`); }
      const started = Date.now(), decoder = new StringDecoder("utf8"), queue = [], ready = [];
      let queued = 0, paused = false, working = false, exit = null, settled = false, timer = null, stderr = "", count = 0, slice = Date.now();
      let partial = "", cutting = false, header = null, commit = null, file = null, hunk = null;
      const finish = error => {
        if (settled) return;
        settled = true; clearTimeout(timer); this.children.delete(child);
        if (this.logger) {
          this.logger.perf?.("git.log-patch", Date.now() - started);
          if (error && !this.disposed && error.code !== "ORBIT_GIT_DISPOSED") this.logger.warn?.("git.failed", { command: "log-patch", code: error.code ?? null, signal: error.signal ?? null });
        }
        if (error) { try { child.kill(); } catch { /* Already exited. */ } reject(this.disposed ? disposedError() : error); }
        else resolve({ commits: count });
      };
      const arm = () => { clearTimeout(timer); if (!settled && !paused) timer = setTimeout(() => finish(gitFailure("log", { timedOut: true, killed: true }, stderr)), this.timeout); };
      const closeFile = () => {
        if (file && commit) {
          const { kept: _kept, ...entry } = file;
          if (!entry.path) entry.path = entry.oldPath || "";
          if (entry.status === "A") entry.oldPath = "";
          else if (entry.status !== "R") entry.oldPath = entry.path;
          if (entry.path) commit.files.push(entry);
        }
        file = null; hunk = null;
      };
      const closeCommit = () => { closeFile(); if (commit) { ready.push(commit); count++; } commit = null; };
      const keepLine = (list, text, cut) => {
        if (cut) file.cut = (file.cut || 0) + 1;
        if (file.kept >= PATCH_LINES) { file.dropped = (file.dropped || 0) + 1; return; }
        file.kept++; list.push(text);
      };
      const startHeader = fields => {
        const [, , sha = "", email = "", time = "", message = ""] = fields;
        if (!SHA.test(sha)) throw unexpected("log");
        commit = { sha, email, login: loginFromEmail(email), at: /^\d+$/.test(time) ? Number(time) * 1000 : 0, message: message.slice(0, 65536), files: [] };
      };
      const line = (text, cut) => {
        if (header !== null) {
          header += `\n${text}`;
          if (header.length > PATCH_HEADER) throw unexpected("log");
          const fields = header.split("\0");
          if (fields.length >= 7) { header = null; startHeader(fields); }
          return;
        }
        if (text.startsWith(`\0${MARK}\0`)) {
          closeCommit();
          const fields = text.split("\0");
          if (fields.length >= 7) startHeader(fields); else header = text;
          return;
        }
        if (!commit) return;
        if (hunk && (hunk.removedLeft > 0 || hunk.addedLeft > 0)) {
          const sign = text[0];
          if (sign === "-" && hunk.removedLeft > 0) { hunk.removedLeft--; keepLine(hunk.entry.removed, text.slice(1), cut); return; }
          if (sign === "+" && hunk.addedLeft > 0) { hunk.addedLeft--; keepLine(hunk.entry.added, text.slice(1), cut); return; }
          if (sign === "\\" || sign === " ") return;
          hunk = null;
        }
        if (text.startsWith("\\")) return;
        if (text.startsWith("diff --git ")) { closeFile(); file = { path: diffGitPath(text.slice(11)), oldPath: "", status: "M", hunks: [], kept: 0 }; return; }
        if (!file) return;
        const match = HUNK.exec(text);
        if (match) {
          const entry = { start: Number(match[3]), oldStart: Number(match[1]), removed: [], added: [] };
          file.hunks.push(entry);
          hunk = { entry, removedLeft: match[2] === undefined ? 1 : Number(match[2]), addedLeft: match[4] === undefined ? 1 : Number(match[4]) };
          return;
        }
        if (text.startsWith("new file mode")) file.status = "A";
        else if (text.startsWith("deleted file mode")) file.status = "D";
        else if (text.startsWith("rename from ")) { file.status = "R"; file.oldPath = unquote(text.slice(12)); }
        else if (text.startsWith("rename to ")) { file.status = "R"; file.path = unquote(text.slice(10)); }
        else if (text.startsWith("index ")) { const blobs = /^index ([0-9a-f]{40,64})\.\.([0-9a-f]{40,64})(?: |$)/.exec(text); if (blobs) { file.oldBlob = zero(blobs[1]); file.newBlob = zero(blobs[2]); } }
        else if (text.startsWith("Binary files ") || text.startsWith("GIT binary patch")) file.binary = true;
        else if (text.startsWith("--- ")) { const path = headerPath(text.slice(4), "a/"); if (path && file.status !== "R") file.oldPath = path; if (path && !file.path) file.path = path; }
        else if (text.startsWith("+++ ")) { const path = headerPath(text.slice(4), "b/"); if (path) file.path = path; else if (file.status !== "R") file.status = "D"; }
      };
      const feed = text => {
        let at = 0;
        while (at < text.length) {
          const newline = text.indexOf("\n", at), end = newline < 0 ? text.length : newline;
          if (!cutting) {
            partial += text.slice(at, end);
            if (partial.length > PATCH_LINE + 1) {
              if (header === null && partial.charCodeAt(0) !== 0) { partial = partial.slice(0, PATCH_LINE + 1); cutting = true; }
              else if (partial.length > PATCH_HEADER) throw unexpected("log");
            }
          }
          if (newline < 0) break;
          const value = header === null && partial.endsWith("\r") ? partial.slice(0, -1) : partial, wasCut = cutting;
          partial = ""; cutting = false; at = newline + 1;
          line(value, wasCut);
        }
      };
      const pace = async () => { if (Date.now() - slice >= PATCH_SLICE) { await yieldTurn(); slice = Date.now(); } if (!paused && !exit) arm(); };
      const pump = async () => {
        if (working || settled) return;
        working = true;
        try {
          while (!settled && (queue.length || ready.length)) {
            if (ready.length) { clearTimeout(timer); await onCommit(ready.shift()); slice = Date.now(); await pace(); continue; }
            const chunk = queue.shift(); queued -= chunk.length;
            feed(decoder.write(chunk));
            await pace();
            if (paused && queued < PATCH_QUEUE / 4 && !settled) { paused = false; child.stdout.resume(); arm(); }
          }
          if (!settled && exit) {
            if (this.disposed) { finish(disposedError()); return; }
            if (exit.code !== 0) { finish(gitFailure("log", { code: exit.code, signal: exit.signal, killed: false }, stderr)); return; }
            feed(decoder.end());
            if (header !== null) throw unexpected("log");
            if (partial) { const value = partial; partial = ""; line(value, cutting); }
            closeCommit();
            while (!settled && ready.length) { clearTimeout(timer); await onCommit(ready.shift()); slice = Date.now(); await pace(); }
            finish(null);
          }
        } catch (error) { finish(error); } finally { working = false; }
        if (!settled && (queue.length || ready.length || exit)) void pump();
      };
      child.stdout.on("data", chunk => {
        if (settled) return;
        queue.push(chunk); queued += chunk.length;
        if (queued > PATCH_QUEUE && !paused) { paused = true; child.stdout.pause(); clearTimeout(timer); } else arm();
        void pump();
      });
      child.stderr?.on("data", chunk => { if (stderr.length < 4096) stderr += chunk.toString("utf8"); });
      child.on("error", error => finish(gitFailure("log", error, stderr)));
      child.on("close", (code, signal) => { exit = { code: Number.isInteger(code) ? code : signal ? null : 0, signal: signal || null }; clearTimeout(timer); void pump(); });
      arm();
    });
  }

  // Streaming NUL-delimited --raw parser for addition/deletion/rename events with exclusion pathspecs (`PERF-01`).
  fileEvents({ since = 0, until = 0, head = "HEAD", exclude = STORE_EXCLUDES } = {}) {
    return new Promise((resolve, reject) => {
      let args, child;
      try {
        this.ready();
        const skip = [...new Set(Array.from(exclude || [], excludePathspec))];
        args = this.argv(["log", "--no-merges", "--full-history", "--date-order", "--reverse", "--diff-filter=ADR", "-M", `-l${RENAME_LIMIT}`, "--raw", "--no-abbrev", "-z",
          "--no-color", "--no-show-signature", `--format=%x00${MARK}%x00%H%x00%aE%x00%at`, ...windowArgs(since, until), revision(head), "--", ...skip]);
      } catch (error) { reject(error); return; }
      try { child = this.spawn(this.gitPath, args, { env: gitEnv(), windowsHide: true, stdio: ["ignore", "pipe", "pipe"] }); }
      catch (error) { reject(gitFailure("log", error)); return; }
      this.children.add(child);
      const started = Date.now(), decoder = new StringDecoder("utf8"), queue = [], commits = [];
      let queued = 0, paused = false, working = false, exit = null, settled = false, timer = null, stderr = "", slice = Date.now();
      let pending = "", current = null, expectedFields = null;

      const finish = error => {
        if (settled) return;
        settled = true; clearTimeout(timer); this.children.delete(child);
        if (this.logger) {
          this.logger.perf?.("git.file-events", Date.now() - started);
          if (error && !this.disposed && error.code !== "ORBIT_GIT_DISPOSED") this.logger.warn?.("git.failed", { command: "file-events", code: error.code ?? null, signal: error.signal ?? null });
        }
        if (error) { try { child.kill(); } catch { /* Already exited. */ } reject(this.disposed ? disposedError() : error); }
        else resolve(commits);
      };
      const arm = () => { clearTimeout(timer); if (!settled && !paused) timer = setTimeout(() => finish(gitFailure("log", { timedOut: true, killed: true }, stderr)), this.timeout); };

      const pushToken = raw => {
        if (expectedFields) {
          expectedFields.buf.push(raw);
          if (expectedFields.buf.length < expectedFields.need) return;
          const kind = expectedFields.kind, buf = expectedFields.buf;
          expectedFields = null;
          if (kind === "commit") {
            const [sha, email = "", time = ""] = buf;
            if (!SHA.test(sha || "")) throw unexpected("log");
            current = { sha, email, login: loginFromEmail(email), at: /^\d+$/.test(time) ? Number(time) * 1000 : 0, changes: [] };
            commits.push(current);
          } else {
            const { match, two } = kind;
            const first = buf[0], second = two ? buf[1] : "";
            if (!current || !first || second === undefined || (two && !second)) throw unexpected("log");
            const letter = match[5] === "C" ? "A" : match[5];
            if ("ADR".includes(letter)) {
              current.changes.push({ status: letter, path: two ? second : first, oldPath: letter === "A" ? "" : first,
                oldBlob: letter === "A" ? "" : zero(match[3]), newBlob: letter === "D" ? "" : zero(match[4]) });
            }
          }
          return;
        }
        const token = raw.replace(/^\n+/, "");
        if (!token) return;
        if (token === MARK) {
          expectedFields = { kind: "commit", need: 3, buf: [] };
          return;
        }
        const match = /^:(\d{6}) (\d{6}) ([0-9a-f]{40,64}) ([0-9a-f]{40,64}) ([ACDMRTUXB])\d*$/.exec(token);
        if (!match || !current) throw unexpected("log");
        const two = "RC".includes(match[5]);
        expectedFields = { kind: { match, two }, need: two ? 2 : 1, buf: [] };
      };

      const feedText = text => {
        let from = 0;
        while (from < text.length) {
          const nul = text.indexOf("\0", from);
          if (nul < 0) {
            pending += text.slice(from);
            if (pending.length > PATCH_HEADER) throw unexpected("log");
            break;
          }
          const token = pending + text.slice(from, nul);
          pending = "";
          pushToken(token);
          from = nul + 1;
        }
      };

      const pace = async () => { if (Date.now() - slice >= PATCH_SLICE) { await yieldTurn(); slice = Date.now(); } if (!paused && !exit) arm(); };
      const pump = async () => {
        if (working || settled) return;
        working = true;
        try {
          while (!settled && queue.length) {
            const chunk = queue.shift(); queued -= chunk.length;
            feedText(decoder.write(chunk));
            await pace();
            if (paused && queued < PATCH_QUEUE / 4 && !settled) { paused = false; child.stdout.resume(); arm(); }
          }
          if (!settled && exit) {
            if (this.disposed) { finish(disposedError()); return; }
            if (exit.code !== 0) { finish(gitFailure("log", { code: exit.code, signal: exit.signal, killed: false }, stderr)); return; }
            feedText(decoder.end());
            if (pending) pushToken(pending);
            pending = "";
            if (expectedFields) throw unexpected("log");
            finish(null);
          }
        } catch (error) { finish(error); } finally { working = false; }
        if (!settled && (queue.length || exit)) void pump();
      };
      child.stdout.on("data", chunk => {
        if (settled) return;
        queue.push(chunk); queued += chunk.length;
        if (queued > PATCH_QUEUE && !paused) { paused = true; child.stdout.pause(); clearTimeout(timer); } else arm();
        void pump();
      });
      child.stderr?.on("data", chunk => { if (stderr.length < 4096) stderr += chunk.toString("utf8"); });
      child.on("error", error => finish(gitFailure("log", error, stderr)));
      child.on("close", (code, signal) => { exit = { code: Number.isInteger(code) ? code : signal ? null : 0, signal: signal || null }; clearTimeout(timer); void pump(); });
      arm();
    });
  }

  async ignored(path) {
    const { code } = await this.run(["check-ignore", "-q", "--", `./${repoPath(path)}`], { codes: [1] });
    return code === 0;
  }

  async addedFiles({ since = 0, until = 0, head = "HEAD", exclude = STORE_EXCLUDES } = {}) {
    const skip = [...new Set(Array.from(exclude || [], excludePathspec))];
    const { stdout } = await this.run(["log", "--no-merges", "--full-history", "--diff-filter=A", "-M", `-l${RENAME_LIMIT}`, "--name-only", "-z", "--no-color", "--no-show-signature",
      `--format=%x00${MARK}%x00%H%x00%aE%x00%at%x00`, ...windowArgs(since, until), revision(head), "--", ":(exclude,glob,icase)**/*.md", ...skip], { maxBuffer: 4 * LARGE });
    const tokens = stdout.toString("utf8").split("\0"), out = [];
    let current = null;
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i].replace(/^\n+/, "");
      if (!token) continue;
      if (token === MARK) {
        const [sha, email = "", time = ""] = tokens.slice(i + 1, i + 4); i += 3;
        if (!SHA.test(sha || "")) throw unexpected("log");
        current = { sha, email, login: loginFromEmail(email), at: /^\d+$/.test(time) ? Number(time) * 1000 : 0, paths: [] };
        out.push(current); continue;
      }
      if (current && !/\.md$/i.test(token)) current.paths.push(token);
    }
    return out.filter(commit => commit.paths.length);
  }

  async blame(rev, path, lines) {
    const target = revision(rev), file = repoPath(path);
    const wanted = [...new Set(Array.from(lines || [], Number).filter(line => Number.isSafeInteger(line) && line > 0))].sort((a, b) => a - b);
    const result = new Map();
    if (!wanted.length) return result;
    let ranges = [];
    for (const line of wanted) { const last = ranges.at(-1); if (last && line === last[1] + 1) last[1] = line; else ranges.push([line, line]); }
    if (ranges.length > MAX_RANGES) ranges = [[wanted[0], wanted.at(-1)]];
    const { stdout } = await this.run(["blame", "--porcelain", "--no-textconv", ...ranges.flatMap(([from, to]) => ["-L", `${from},${to}`]), target, "--", file], { maxBuffer: LARGE });
    const owners = new Map(), emails = new Map(); let current = null;
    for (const line of stdout.toString("utf8").split("\n")) {
      if (line.startsWith("\t")) continue;
      const header = /^([0-9a-f]{40}|[0-9a-f]{64}) \d+ (\d+)(?: \d+)?$/.exec(line);
      if (header) { current = header[1]; owners.set(Number(header[2]), current); }
      else if (current && line.startsWith("author-mail ")) emails.set(current, line.slice(12).trim().replace(/^<|>$/g, ""));
    }
    for (const line of wanted) {
      const sha = owners.get(line), email = sha ? emails.get(sha) || "" : "";
      if (sha) result.set(line, { sha, email, login: loginFromEmail(email) });
    }
    return result;
  }

  dispose() {
    this.disposed = true;
    for (const child of this.children) { try { child.kill(); } catch { /* Already exited. */ } }
    this.children.clear();
  }
}

function inside(folder, target) {
  const relative = paths.relative(paths.resolve(folder).toLowerCase(), paths.resolve(target).toLowerCase());
  return !relative || (relative !== ".." && !relative.startsWith(`..${paths.sep}`) && !paths.isAbsolute(relative));
}

const POSIX_GIT_PREFIXES = [
  "/usr/bin/",
  "/usr/local/bin/",
  "/bin/",
  "/opt/homebrew/bin/",
  "/opt/homebrew/cellar/git/",
  "/usr/local/cellar/git/",
  "/opt/local/bin/",
  "/library/developer/commandlinetools/",
  "/applications/xcode.app/",
  "/run/current-system/sw/bin/",
  "/nix/store/",
  "/home/linuxbrew/.linuxbrew/",
];

const WIN_GIT_PREFIXES = [
  /^[a-z]:\/program files\/git\//i,
  /^[a-z]:\/program files \(x86\)\/git\//i,
  /^[a-z]:\/programdata\/chocolatey\/bin\//i,
  /^[a-z]:\/windows\/system32\//i,
];

function isStandardGitLocation(target) {
  const normalized = String(target || "").replace(/\\/g, "/");
  if (/^(?:\/\/|\\\\\?\\UNC\/)/i.test(normalized)) return false;
  if (/(?:^|\/)\.\.(?:$|\/)/.test(normalized)) return false;
  if (/^[a-z]:\//i.test(normalized)) return WIN_GIT_PREFIXES.some(re => re.test(normalized));
  if (!normalized.startsWith("/")) return false;
  const lower = normalized.toLowerCase();
  return POSIX_GIT_PREFIXES.some(prefix => lower.startsWith(prefix));
}

/**
 * Validates that a configured `gitPath` is either bare `git`/`git.exe` or an executable
 * inside a standard system directory (never a UNC share or Vault-internal script).
 */
function trustedGit(value, app) {
  if (typeof value !== "string" || !value.trim() || /[\0\r\n]/.test(value)) return null;
  const candidate = value.trim();
  // Reject UNC shares and double-slash network paths immediately (`V3-03`).
  if (/^(?:\\\\|\/\/)/.test(candidate) || /^\\\\\?\\UNC\\/i.test(candidate)) return null;
  if (!/^git(?:\.exe)?$/i.test(candidate.split(/[\\/]/).at(-1))) return null;
  if (/^git(?:\.exe)?$/i.test(candidate)) return candidate;
  const isAbs = paths.posix.isAbsolute(candidate) || paths.win32.isAbsolute(candidate);
  if (!isAbs) return null;
  if (!isStandardGitLocation(candidate)) return null;
  let resolved = null;
  try {
    if (fs.existsSync(candidate)) {
      resolved = fs.realpathSync(candidate);
      if (!isStandardGitLocation(resolved)) return null;
    }
  } catch { return null; }
  try {
    const base = app?.vault?.adapter?.getBasePath?.();
    if (typeof base === "string" && base) {
      const real = entry => { try { return fs.realpathSync(entry); } catch { return entry; } };
      const targets = resolved ? [candidate, resolved] : [candidate];
      if (targets.some(target => [base, real(base)].some(folder => inside(folder, target)))) return null;
    }
  } catch { return null; }
  return candidate;
}

async function gitBinary(app) {
  try {
    let value = null;
    try { value = app?.loadLocalStorage?.("obsidian-git:gitPath"); } catch { value = null; }
    if (typeof value !== "string" || !value.trim()) {
      const dir = app?.vault?.configDir, adapter = app?.vault?.adapter;
      if (typeof dir === "string" && dir && typeof adapter?.read === "function") {
        try { value = JSON.parse(await adapter.read(`${dir}/plugins/obsidian-git/data.json`))?.gitPath; } catch { value = null; }
      }
    }
    if (typeof value !== "string" || !value.trim()) return "git";
    return trustedGit(value, app) || "git";
  } catch { return "git"; }
}

const HEAD_WATCHERS = "__orbitHeadWatchers1";
function watchHead({ root, fs: files = fs, interval = 2000, onChange }) {
  const period = Number.isFinite(interval) && interval >= 100 ? interval : 2000;
  const shared = files === fs ? (globalThis[HEAD_WATCHERS] ||= new Map()) : null;
  let watcher = shared?.get(root);
  if (!watcher) {
    watcher = headPoller({ root, files, interval: period, onStop: () => shared?.delete(root) });
    shared?.set(root, watcher);
  }
  return watcher.subscribe(onChange, period);
}

function headPoller({ root, files, interval, onStop }) {
  const io = files.promises || { stat: async file => files.statSync(file), readFile: async (file, encoding) => files.readFileSync(file, encoding) };
  let stopped = false, busy = false, last = null, timer = null, period = interval;
  const subscribers = new Set();
  const read = async file => { try { return await io.readFile(file, "utf8"); } catch { return null; } };
  const stat = async file => { try { const info = await io.stat(file); return `${info.mtimeMs}:${info.size}`; } catch { return "-"; } };
  const gitDir = async () => {
    const dot = paths.join(root, ".git");
    try { if ((await io.stat(dot)).isDirectory()) return dot; } catch { return null; }
    const pointer = /^gitdir:\s*(.+?)\s*$/m.exec(await read(dot) || "")?.[1];
    return pointer ? paths.resolve(root, pointer) : null;
  };
  const safeRef = ref => /^refs\/[^\0\r\n\\]+$/.test(ref) && ref.split("/").every(part => part && part !== "." && part !== "..");
  const signature = async () => {
    const dir = await gitDir();
    if (!dir) return "none";
    const common = await read(paths.join(dir, "commondir")), sharedDir = common?.trim() ? paths.resolve(dir, common.trim()) : dir;
    const headFile = paths.join(dir, "HEAD"), head = await read(headFile), ref = /^ref:\s*(\S+)\s*$/.exec(head || "")?.[1];
    const parts = [dir, await stat(headFile), head];
    if (ref && safeRef(ref)) for (const folder of new Set([dir, sharedDir])) { const file = paths.join(folder, ...ref.split("/")); parts.push(await stat(file), await read(file)); }
    parts.push(await stat(paths.join(sharedDir, "packed-refs")), await stat(paths.join(sharedDir, "reftable", "tables.list")));
    return JSON.stringify(parts);
  };
  const hidden = () => { try { return typeof document !== "undefined" && document.hidden === true && last !== null; } catch { return false; } };
  const tick = async () => {
    if (busy || stopped || hidden()) return;
    busy = true;
    try {
      const next = await signature();
      if (stopped) return;
      const changed = last !== null && next !== last; last = next;
      if (changed) {
        const reg = sharedHeadRegistry();
        try {
          const resolved = fs.realpathSync(paths.resolve(root));
          const bucket = reg.get(resolved);
          if (bucket) { bucket.headAt = 0; bucket.ring.clear(); }
        } catch { /* Non-fs test poller. */ }
        for (const listener of [...subscribers]) {
          try { const result = listener?.(); if (typeof result?.catch === "function") result.catch(() => {}); } catch { /* The watcher never throws. */ }
        }
      }
    } catch { /* The watcher never throws. */ } finally { busy = false; }
  };
  const visible = () => { try { if (!document.hidden) void tick(); } catch { /* No document. */ } };
  const start = () => {
    if (timer) clearInterval(timer);
    timer = setInterval(() => { void tick(); }, period);
    timer?.unref?.();
  };
  try { if (typeof document !== "undefined") document.addEventListener("visibilitychange", visible); } catch { /* No document. */ }
  start();
  void tick();
  return {
    subscribe(listener, wanted) {
      subscribers.add(listener);
      if (wanted < period) { period = wanted; start(); }
      let done = false;
      return () => {
        if (done) return;
        done = true; subscribers.delete(listener);
        if (subscribers.size) return;
        stopped = true; clearInterval(timer); onStop?.();
        try { if (typeof document !== "undefined") document.removeEventListener("visibilitychange", visible); } catch { /* No document. */ }
      };
    },
  };
}

module.exports = {
  GitHistory,
  gitBinary,
  trustedGit,
  useGitLogger,
  watchHead,
  movesOf,
  parseRawLog,
  RENAME_LIMIT,
  STORE_EXCLUDES,
};
