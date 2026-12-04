"use strict";

const childProcess = require("node:child_process");
const fs = require("node:fs");
const paths = require("node:path");
const { StringDecoder } = require("node:string_decoder");
const { loginFromEmail } = require("../runtime/login");
const { yieldTurn } = require("../runtime/schedule");
const { GIT_BINARY_MEMO_MS, gitBinary, gitEnv, resolveGitShim, trustedGit } = require("./git-binary");

const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const MARK = "ORBIT//COMMIT";
const SMALL = 1048576, LARGE = 64 * 1048576, MAX_RANGES = 200, RENAME_LIMIT = 4000, PASTE_MS = 3600000;
const STORE_EXCLUDES = Object.freeze(["Collaboration/**", "collaboration/**"]);
const EMPTY_BLOBS = new Set(["e69de29bb2d1d6434b8b29ae775ad8c2e48c5391", "473a0f4c3be8a93681a267e3b1e9a7dcda1185436fe141f7749120a303721813"]);
const MARKDOWN = ":(glob,icase)**/*.md";
const PATCH_LINES = 20000, PATCH_LINE = 20000, PATCH_QUEUE = 4 * 1048576, PATCH_HEADER = 1048576, PATCH_SLICE = 16;
const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;
const MOVES_PRUNE_EVERY_COMMITS = 200, MOVES_INDEX_VERSION = 1;
const GIT_RESULTS_KEY = Symbol.for("orbit.gitHistory.results.v2");
const GIT_RESULT_CACHE_MAX_BYTES = 16 * 1048576, GIT_RESULT_ENTRY_MAX_BYTES = 8 * 1048576, GIT_RESULT_CACHE_ROOTS_MAX = 32, NOTE_LOG_MAX_STEPS = 8;
const HEAD_WATCHERS_KEY = Symbol.for("orbit.gitHistory.headWatchers.v2");
const CHANGE_BUS_KEY = Symbol.for("orbit.changes.v1");
const HEAD_SIGNATURES_KEY = Symbol.for("orbit.gitHistory.headSignatures.v1");
const CONFIG_CACHE_KEY = Symbol.for("orbit.gitHistory.configCache.v1");
const HEAD_POLL_ACTIVE_MS = 2000, HEAD_POLL_IDLE_MS = 16000, HEAD_POLL_IDLE_AFTER_MS = 30000, HEAD_POLL_MIN_MS = 100;
const HEAD_OUTSIDE_GRACE_MS = 1500, HEAD_SIGNATURE_MAX_AGE_MS = 1000, HEAD_ANNOUNCED_KEPT = 64, BATCH_IDLE_MS = 30000;

function revision(value, head = true) {
  if ((head && value === "HEAD") || (typeof value === "string" && SHA.test(value))) return value;
  throw new TypeError("Invalid Git revision.");
}

function repoPath(value) {
  if (typeof value !== "string" || !value || value.length > 4096 || /[\0\r\n]/.test(value) || value.startsWith("/")
    || value.split("/").some(p => !p || p === "." || p === "..")) throw new TypeError("Invalid repository path.");
  return value;
}

function excludePathspec(entry) {
  if (typeof entry !== "string" || !entry || entry.length > 4096 || /[\0\r\n]/.test(entry) || entry.startsWith("/")) throw new TypeError("Invalid exclusion path.");
  const clean = entry.replace(/\/+$/, "");
  if (!clean || clean.split("/").some(p => !p || p === "." || p === "..")) throw new TypeError("Invalid exclusion path.");
  return clean.includes("*") ? `:(exclude)${clean}` : `:(exclude,literal,icase)${clean}`;
}

function blobSpec(value) {
  const at = typeof value === "string" ? value.indexOf(":") : -1;
  if (at < 0) return revision(value, false);
  const rev = value.slice(0, at);
  revision(rev.endsWith("^") ? rev.slice(0, -1) : rev); repoPath(value.slice(at + 1)); return value;
}

const statusOf = ch => (ch === "C" ? "A" : "ADMRT".includes(ch) ? ch : "");
const zero = sha => (/^0+$/.test(sha) ? "" : sha);
const isSigpipe = (err, stderr = "") => err?.signal === "SIGPIPE" || err?.code === "EPIPE" || err?.code === 141 || (Number.isInteger(err?.code) && err.code > 0 && /sigpipe|broken pipe/i.test(String(stderr || "")));
const disposedError = () => Object.assign(new Error("The Git history reader was disposed."), { code: "ORBIT_GIT_DISPOSED" });
const abortedError = () => Object.assign(new Error("The Git read was cancelled."), { code: "ORBIT_GIT_ABORTED" });
const isAbort = err => err?.name === "AbortError" || err?.code === "ABORT_ERR";
const unexpected = cmd => new Error(`Unexpected git ${cmd} output.`);

function gitFailure(command, error, stderr = "") {
  const detail = String(stderr || "").trim().split(/\r?\n/)[0].slice(0, 200);
  let reason, timedOut = false;
  if (error?.code === "ENOENT") reason = "could not start Git";
  else if (error?.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") reason = "exceeded its output limit";
  else if (isSigpipe(error, stderr) && !error?.timedOut) reason = "ended early (SIGPIPE)";
  else if (error?.timedOut || error?.killed) { reason = "timed out"; timedOut = true; }
  else if (error?.signal) reason = `ended with signal ${error.signal}`;
  else reason = `failed${Number.isInteger(error?.code) ? ` with exit code ${error.code}` : ""}`;
  return Object.assign(new Error(`git ${command} ${reason}${detail ? `: ${detail}` : "."}`), { code: error?.code ?? null, signal: error?.signal ?? null, timedOut });
}

function onAbort(signal, stop) {
  if (!signal || typeof signal.addEventListener !== "function") return () => {};
  const fn = () => stop();
  signal.addEventListener("abort", fn, { once: true });
  return () => signal.removeEventListener("abort", fn);
}

function parseLog(text, details = false) {
  const tokens = text.split("\0"), commits = [];
  let current = null;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i].replace(/^\n+/, "");
    if (!token) continue;
    if (token === MARK) {
      const [sha, email = "", time = "", parents = "", message = ""] = tokens.slice(i + 1, i + (details ? 6 : 4));
      i += details ? 5 : 3;
      if (!SHA.test(sha || "")) throw unexpected("log");
      current = { sha, email, login: loginFromEmail(email), at: /^\d+$/.test(time) ? Number(time) * 1000 : 0, paths: [] };
      if (details) Object.assign(current, { parents: parents.split(" ").filter(p => SHA.test(p)), message: String(message).slice(0, 65536) });
      commits.push(current); continue;
    }
    const m = /^([ACDMRTUXB])\d*$/.exec(token), two = m && "RC".includes(m[1]);
    const first = tokens[++i], second = two ? tokens[++i] : "";
    if (!m || !current || !first || second === undefined || (two && !second)) throw unexpected("log");
    const status = statusOf(m[1]);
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
      commits.push({ sha, email, login: loginFromEmail(email), at: /^\d+$/.test(time) ? Number(time) * 1000 : 0, subject: subject.trim(), assisted: /^Assisted-by:/mi.test(body), path: "", oldPath: "" });
      continue;
    }
    const m = /^([ACDMRT])\d*$/.exec(token), cur = commits.at(-1);
    if (!m || !cur) continue;
    const two = "RC".includes(m[1]), first = tokens[++i] || "", second = two ? tokens[++i] || "" : "";
    if (!cur.path) { cur.path = two ? second : first; cur.oldPath = two ? first : ""; }
  }
  return commits;
}

function parseNumstat(text) {
  const tokens = text.split("\0"), counts = new Map();
  let sha = "";
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i].replace(/^\n+/, "");
    if (token === MARK) { sha = tokens[++i] || ""; continue; }
    const m = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(token);
    if (!m || !SHA.test(sha)) continue;
    if (!m[3]) i += 2;
    if (!counts.has(sha)) counts.set(sha, { added: m[1] === "-" ? 0 : Number(m[1]), removed: m[2] === "-" ? 0 : Number(m[2]) });
  }
  return counts;
}

function parseRaw(text) {
  const tokens = text.split("\0"), changes = [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i].replace(/^\n+/, "");
    if (!token) continue;
    const m = /^:(\d{6}) (\d{6}) ([0-9a-f]{40,64}) ([0-9a-f]{40,64}) ([ACDMRTUXB])\d*$/.exec(token), two = m && "RC".includes(m[5]);
    const first = tokens[++i], second = two ? tokens[++i] : "";
    if (!m || !first || second === undefined || (two && !second)) throw unexpected("diff");
    const status = statusOf(m[5]);
    if (!status) continue;
    const copy = m[5] === "C";
    changes.push({ status, path: two ? second : first, oldPath: status === "A" ? "" : first, oldMode: copy ? "000000" : m[1], newMode: m[2], oldBlob: copy ? "" : zero(m[3]), newBlob: zero(m[4]) });
  }
  return changes;
}

function parseRawLog(text) {
  const tokens = text.split("\0"), commits = [];
  let current = null;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i].replace(/^\n+/, "");
    if (!token) continue;
    if (token === MARK) {
      const [sha, email = "", time = ""] = tokens.slice(i + 1, i + 4); i += 3;
      if (!SHA.test(sha || "")) throw unexpected("log");
      current = { sha, email, login: loginFromEmail(email), at: /^\d+$/.test(time) ? Number(time) * 1000 : 0, changes: [] };
      commits.push(current); continue;
    }
    const m = /^:(\d{6}) (\d{6}) ([0-9a-f]{40,64}) ([0-9a-f]{40,64}) ([ACDMRTUXB])\d*$/.exec(token), two = m && "RC".includes(m[5]);
    const first = tokens[++i], second = two ? tokens[++i] : "";
    if (!m || !current || !first || second === undefined || (two && !second)) throw unexpected("log");
    const letter = m[5] === "C" ? "A" : m[5];
    if ("ADR".includes(letter)) current.changes.push({ status: letter, path: two ? second : first, oldPath: letter === "A" ? "" : first, oldBlob: letter === "A" ? "" : zero(m[3]), newBlob: letter === "D" ? "" : zero(m[4]) });
  }
  return commits;
}

function trackMoves(commits, state = null) {
  const moves = [], open = new Map();
  for (const [blob, items] of Array.isArray(state?.open) ? state.open : []) if (typeof blob === "string" && Array.isArray(items)) open.set(blob, items.map(x => ({ ...x })));
  const offset = Number.isSafeInteger(state?.count) && state.count >= 0 ? state.count : 0;
  commits.forEach((commit, pos) => {
    const index = offset + pos, added = new Map(), deleted = new Map();
    for (const c of commit.changes) {
      if (c.status === "R" && c.oldPath && c.path && c.oldPath !== c.path) moves.push({ sha: commit.sha, login: commit.login, email: commit.email, at: commit.at, from: c.oldPath, to: c.path });
      else if (c.status === "A" && c.newBlob && !EMPTY_BLOBS.has(c.newBlob)) added.set(c.newBlob, [...(added.get(c.newBlob) || []), c.path]);
      else if (c.status === "D" && c.oldBlob && !EMPTY_BLOBS.has(c.oldBlob)) deleted.set(c.oldBlob, [...(deleted.get(c.oldBlob) || []), c.oldPath]);
    }
    for (const [blob, found] of added) {
      const here = deleted.get(blob) || [], earlier = (open.get(blob) || []).filter(item => item.login && item.login === commit.login && commit.at - item.at <= PASTE_MS && commit.at >= item.at - 60000);
      let from = "";
      if (here.length === 1 && found.length === 1) { from = here[0]; deleted.delete(blob); }
      else if (!here.length && earlier.length === 1 && found.length === 1) { from = earlier[0].path; open.set(blob, open.get(blob).filter(item => item !== earlier[0])); }
      if (from && from !== found[0]) moves.push({ sha: commit.sha, login: commit.login, email: commit.email, at: commit.at, from, to: found[0], inferred: true });
    }
    for (const [blob, found] of deleted) if (found.length === 1) open.set(blob, [...(open.get(blob) || []), { path: found[0], login: commit.login, at: commit.at, index }]);
    if (index % MOVES_PRUNE_EVERY_COMMITS === 0) for (const [blob, items] of open) { const kept = items.filter(x => commit.at - x.at <= PASTE_MS); if (kept.length) open.set(blob, kept); else open.delete(blob); }
  });
  return { moves, state: { open: [...open], count: offset + commits.length } };
}

const movesOf = commits => trackMoves(commits).moves;

function createMovesIndex({ git, store = null }) {
  let head = null, moves = [], state = null, loaded = null, fromStore = false, current = false;
  const load = () => (loaded ||= (async () => {
    try {
      const v = await store?.read?.();
      if (v && v.version === MOVES_INDEX_VERSION && SHA.test(v.head || "") && Array.isArray(v.moves) && v.state && Array.isArray(v.state.open) && Number.isSafeInteger(v.state.count)) {
        const ok = v.moves.filter(m => m && SHA.test(m.sha || "") && typeof m.from === "string" && typeof m.to === "string");
        if (ok.length === v.moves.length) { head = v.head; moves = ok; state = v.state; fromStore = true; }
      }
    } catch {}
  })());
  return {
    async update(target = null) {
      await load();
      const first = !current; current = true;
      const next = target || await git.head();
      if (!next || next === head) return { restored: first && fromStore && Boolean(next), full: false, base: head, head: next, commits: [], added: [] };
      const base = head && await git.isAncestor(head, next) ? head : null;
      const commits = await git.changes(base, next);
      const tracked = trackMoves(commits, base ? state : null);
      moves = base ? moves.concat(tracked.moves) : tracked.moves;
      head = next; state = tracked.state;
      await Promise.resolve(store?.write?.({ version: MOVES_INDEX_VERSION, head, moves, state })).catch(() => null);
      return { restored: first && Boolean(base), full: !base, base, head, commits, added: tracked.moves };
    },
    moves: () => moves,
    head: () => head,
  };
}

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
    const ch = text[i];
    if (ch === "\"") break;
    if (ch !== "\\") { const cp = text.codePointAt(i); for (const b of Buffer.from(String.fromCodePoint(cp), "utf8")) bytes.push(b); if (cp > 0xffff) i++; continue; }
    const next = text[++i];
    if (/[0-7]/.test(next || "")) { const d = /^[0-7]{1,3}/.exec(text.slice(i))[0]; bytes.push(parseInt(d, 8) & 255); i += d.length - 1; }
    else if (next !== undefined) bytes.push(Object.hasOwn(simple, next) ? simple[next] : next.charCodeAt(0) & 255);
  }
  return Buffer.from(bytes).toString("utf8");
}

function headerPath(rest, prefix) {
  const v = unquote(rest.replace(/\t$/, ""));
  return v === "/dev/null" ? null : v.startsWith(prefix) ? v.slice(prefix.length) : v;
}

function diffGitPath(rest) {
  if (rest.startsWith("\"")) { const m = /^("(?:[^"\\]|\\.)*")\s+("(?:[^"\\]|\\.)*"|\S.*)$/.exec(rest); return m ? headerPath(m[2], "b/") || "" : ""; }
  const size = (rest.length - 5) / 2;
  if (!Number.isInteger(size) || size < 1 || !rest.startsWith("a/")) return "";
  const first = rest.slice(2, 2 + size), second = rest.slice(5 + size);
  return rest.slice(2 + size, 5 + size) === " b/" && first === second ? first : "";
}

function cloneCached(val) {
  if (val instanceof Map) {
    const out = new Map();
    for (const [k, v] of val) out.set(k, Array.isArray(v) ? v.map(x => (x && typeof x === "object" ? { ...x } : x)) : v);
    return out;
  }
  if (Array.isArray(val)) return val.map(x => (x && typeof x === "object" ? { ...x, ...(Array.isArray(x.paths) ? { paths: x.paths.map(p => ({ ...p })) } : {}), ...(Array.isArray(x.changes) ? { changes: x.changes.map(c => ({ ...c })) } : {}) } : x));
  if (val && typeof val === "object" && Array.isArray(val.commits)) return { ...val, commits: cloneCached(val.commits) };
  return val;
}

const createGitResultCache = () => ({ ring: new Map(), inflight: new Map(), toplevel: new Map(), bytes: 0 });

function sharedResultCache(rootKey) {
  const reg = (globalThis[GIT_RESULTS_KEY] ||= new Map());
  let cache = reg.get(rootKey);
  if (!cache) { if (reg.size >= GIT_RESULT_CACHE_ROOTS_MAX) reg.clear(); cache = createGitResultCache(); reg.set(rootKey, cache); }
  return cache;
}

function rememberResult(cache, key, value, bytes) {
  const size = Number.isSafeInteger(bytes) && bytes > 0 ? bytes : 0;
  if (size > GIT_RESULT_ENTRY_MAX_BYTES) return;
  const prev = cache.ring.get(key);
  if (prev) { cache.bytes -= prev.bytes; cache.ring.delete(key); }
  cache.ring.set(key, { value, bytes: size });
  cache.bytes += size;
  for (const [oldest, entry] of cache.ring) {
    if (cache.bytes <= GIT_RESULT_CACHE_MAX_BYTES) break;
    cache.ring.delete(oldest); cache.bytes -= entry.bytes;
  }
}

function moveChain(moves) {
  if (!Array.isArray(moves)) return null;
  const chain = [];
  for (const m of moves) { if (m && SHA.test(m.sha || "")) { try { chain.push({ from: repoPath(m.from), to: repoPath(m.to), sha: m.sha }); } catch {} } }
  return chain;
}

let gitLogger = null;
const useGitLogger = logger => { gitLogger = logger || null; };

async function resolveGitDirs(root, io) {
  const read = async f => { try { return await io.readFile(f, "utf8"); } catch { return null; } };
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
  const commonDir = common?.trim() ? paths.resolve(dir, common.trim()) : dir;
  return { dir, commonDir, worktree };
}

function packedRefSha(text, ref) {
  for (const line of String(text || "").split("\n")) {
    const m = /^([0-9a-f]{40}|[0-9a-f]{64}) (\S+)$/.exec(line.trim());
    if (m && m[2] === ref) return m[1];
  }
  return "";
}

function headIo(files) {
  return files.promises || { stat: async f => files.statSync(f), readFile: async (f, enc) => files.readFileSync(f, enc) };
}

async function readHeadState(root, io, { gitFallback = false } = {}) {
  const read = async f => { try { return await io.readFile(f, "utf8"); } catch { return null; } };
  const stat = async f => { try { const info = await io.stat(f); return `${info.mtimeMs}:${info.size}`; } catch { return "-"; } };
  const dirs = await resolveGitDirs(root, io);
  if (!dirs) return { signature: "none", sha: "", ref: "", unborn: false, worktree: false, commonDir: "" };
  const { dir, commonDir, worktree } = dirs;
  const headFile = paths.join(dir, "HEAD"), head = await read(headFile), ref = /^ref:\s*(\S+)\s*$/.exec(head || "")?.[1] || "";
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
  const reftableStat = await stat(paths.join(commonDir, "reftable", "tables.list"));
  parts.push(packed, reftableStat);
  if (!sha && safe && packed !== "-") sha = packedRefSha(await read(paths.join(commonDir, "packed-refs")), ref);
  if (!sha && reftableStat !== "-" && gitFallback) {
    try {
      const bin = resolveGitShim("git");
      const out = await new Promise((res, rej) => childProcess.execFile(bin, ["-C", root, "rev-parse", "--verify", "--quiet", "HEAD^{commit}"], { encoding: "utf8", env: gitEnv(), timeout: 5000, windowsHide: true }, (e, s) => (e ? rej(e) : res(s))));
      const trimmed = String(out || "").trim();
      if (SHA.test(trimmed)) sha = trimmed;
    } catch {}
  }
  return { signature: JSON.stringify(parts), sha, ref, unborn: Boolean(ref && !sha), worktree, commonDir };
}

async function readHeadOid(repoDir) {
  const s = await readHeadState(repoDir, headIo(fs), { gitFallback: true });
  return { sha: s.sha, ref: s.ref, unborn: s.unborn, worktree: s.worktree, commonDir: s.commonDir };
}

function parseIniConfig(raw) {
  const out = {};
  let section = "";
  for (const rawLine of String(raw || "").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#") || line.startsWith(";")) continue;
    const sec = /^\[([A-Za-z0-9-]+)(?:\s+"([^"]+)")?\]$/.exec(line);
    if (sec) { section = sec[2] ? `${sec[1].toLowerCase()}.${sec[2]}` : sec[1].toLowerCase(); continue; }
    const eq = line.indexOf("=");
    if (eq <= 0 || !section) continue;
    const key = `${section}.${line.slice(0, eq).trim().toLowerCase()}`;
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) val = val.slice(1, -1);
    out[key] = val;
  }
  return out;
}

async function readGitConfig(repoDir, keys = null) {
  const io = headIo(fs);
  const dirs = await resolveGitDirs(repoDir, io);
  if (!dirs) return {};
  const cfgPath = paths.join(dirs.commonDir, "config");
  const cache = (globalThis[CONFIG_CACHE_KEY] ||= new Map());
  let stamp = "";
  try { const st = await io.stat(cfgPath); stamp = `${st.mtimeMs}:${st.size}`; } catch { return {}; }
  let parsed = cache.get(cfgPath);
  if (!parsed || parsed.stamp !== stamp) {
    const raw = await io.readFile(cfgPath, "utf8").catch(() => "");
    parsed = { stamp, map: parseIniConfig(raw) };
    if (cache.size > 64) cache.clear();
    cache.set(cfgPath, parsed);
  }
  if (!Array.isArray(keys) || !keys.length) return { ...parsed.map };
  const picked = {};
  for (const k of keys) {
    const lower = String(k || "").toLowerCase();
    if (Object.hasOwn(parsed.map, lower)) picked[k] = parsed.map[lower];
  }
  return picked;
}

class GitHistory {
  constructor({ root, gitPath = "", execFile = childProcess.execFile, spawn = childProcess.spawn, timeout = 15000, maxBlob = 1048576, logger = gitLogger, remember = false, shareCache = true, resultCache = null } = {}) {
    this.root = root;
    this.gitPath = gitPath || resolveGitShim("git");
    this.execFile = execFile; this.spawn = spawn; this.logger = logger;
    this.timeout = Number.isSafeInteger(timeout) && timeout > 0 ? timeout : 15000;
    this.maxBlob = Number.isSafeInteger(maxBlob) && maxBlob >= 0 ? maxBlob : 1048576;
    this.children = new Set(); this.streams = new Set(); this.disposed = false;
    this.answers = remember ? new Map() : null;
    this.shareCache = Boolean(shareCache && execFile === childProcess.execFile && spawn === childProcess.spawn);
    this.resultCache = resultCache;
    this._resolvedRoot = null;
    this._batch = null;
  }

  _rootKey() {
    if (this._resolvedRoot) return this._resolvedRoot;
    try { this._resolvedRoot = fs.realpathSync(paths.resolve(this.root)); } catch { this._resolvedRoot = paths.resolve(String(this.root || "")); }
    return this._resolvedRoot;
  }

  _results() { return this.resultCache || (this.shareCache ? sharedResultCache(this._rootKey()) : null); }

  async _withHeadRing(kind, headArg, paramsKey, produce) {
    const sha = SHA.test(headArg || "") ? headArg : await this.head();
    const cache = this._results();
    if (!sha || !cache) return (await produce(sha || headArg))[0];
    const key = `${kind}\0${sha}\0${paramsKey}`, hit = cache.ring.get(key);
    if (hit) { cache.ring.delete(key); cache.ring.set(key, hit); return cloneCached(hit.value); }
    const flight = cache.inflight.get(key);
    if (flight && !flight.owner.disposed) {
      try { return cloneCached(await flight.promise); }
      catch (error) { if (this.disposed || error?.code !== "ORBIT_GIT_DISPOSED") throw error; }
    }
    const promise = (async () => {
      const [value, bytes] = await produce(sha);
      if (!this.disposed) rememberResult(cache, key, value, bytes);
      return value;
    })();
    const entry = { promise, owner: this };
    cache.inflight.set(key, entry);
    try { return cloneCached(await promise); }
    finally { if (cache.inflight.get(key) === entry) cache.inflight.delete(key); }
  }

  async remembered(name, a, b, ask) {
    if (!this.answers || !SHA.test(a || "") || !SHA.test(b || "")) return ask();
    const key = `${name}\0${a}\0${b}`;
    if (this.answers.has(key)) return this.answers.get(key);
    const ans = await ask();
    if (this.answers.size >= 512) this.answers.clear();
    this.answers.set(key, ans);
    return ans;
  }

  ready() {
    if (this.disposed) throw disposedError();
    if (typeof this.root !== "string" || !paths.isAbsolute(this.root)) throw new TypeError("The Git history root must be an absolute vault path.");
    if (typeof this.gitPath !== "string" || !this.gitPath.trim() || /[\0\r\n]/.test(this.gitPath)) throw new TypeError("Invalid Git binary.");
  }

  argv(args) { return ["-C", this.root, "-c", "core.quotepath=off", ...args]; }

  run(args, { maxBuffer = SMALL, codes = [], signal = null } = {}) {
    return new Promise((resolve, reject) => {
      try { this.ready(); } catch (error) { reject(error); return; }
      if (signal?.aborted) { reject(abortedError()); return; }
      let child = null;
      const started = Date.now();
      const done = (error, stdout, stderr) => {
        if (child) this.children.delete(child);
        if (this.logger) {
          this.logger.perf?.(`git.${args[0]}`, Date.now() - started);
          if (error && !(Number.isInteger(error.code) && codes.includes(error.code)) && !this.disposed) this.logger.warn?.("git.failed", { command: args[0], code: error.code ?? null, signal: error.signal ?? null });
        }
        if (this.disposed) return reject(disposedError());
        if (isAbort(error) || (error && signal?.aborted)) return reject(abortedError());
        const output = Buffer.isBuffer(stdout) ? stdout : Buffer.from(String(stdout ?? ""));
        if (!error) return resolve({ code: 0, stdout: output });
        if (Number.isInteger(error.code) && codes.includes(error.code)) return resolve({ code: error.code, stdout: output });
        reject(gitFailure(args[0], error, stderr));
      };
      try { child = this.execFile(this.gitPath, this.argv(args), { encoding: "buffer", env: gitEnv(), maxBuffer, timeout: this.timeout, windowsHide: true, ...(signal ? { signal } : {}) }, done); }
      catch (error) { reject(gitFailure(args[0], error)); return; }
      if (child && !this.disposed) this.children.add(child);
    });
  }

  async available() {
    this.ready();
    try {
      const cache = this._results();
      if (cache?.toplevel.get(this.gitPath) !== true) {
        const top = (await this.run(["rev-parse", "--show-toplevel"])).stdout.toString("utf8").trim();
        if (!top || fs.realpathSync(paths.resolve(top)) !== this._rootKey()) return false;
        cache?.toplevel.set(this.gitPath, true);
      }
      return Boolean(await this.head());
    } catch (error) { if (this.disposed) throw error; return false; }
  }

  async _readLooseHead() {
    if (this.run !== GitHistory.prototype.run || this.execFile !== childProcess.execFile || this.spawn !== childProcess.spawn) return null;
    if (typeof this.root !== "string" || !paths.isAbsolute(this.root)) return null;
    try {
      const s = await readHeadState(this.root, headIo(fs), { gitFallback: false });
      return SHA.test(s.sha) ? s.sha : null;
    } catch { return null; }
  }

  async head() {
    const loose = await this._readLooseHead();
    if (loose) return loose;
    const { code, stdout } = await this.run(["rev-parse", "--verify", "--quiet", "HEAD^{commit}"], { codes: [1] });
    const sha = code ? "" : stdout.toString("utf8").trim();
    return SHA.test(sha) ? sha : null;
  }

  invalidateCache() { const c = this._results(); if (c) { c.ring.clear(); c.bytes = 0; } }
  async exists(sha) { return (await this.run(["rev-parse", "--verify", "--quiet", `${revision(sha, false)}^{commit}`], { codes: [1] })).code === 0; }
  async isAncestor(a, b) { return this.remembered("isAncestor", a, b, async () => (await this.run(["merge-base", "--is-ancestor", revision(a), revision(b)], { codes: [1] })).code === 0); }

  async mergeBase(a, b) {
    return this.remembered("mergeBase", a, b, async () => {
      const { code, stdout } = await this.run(["merge-base", revision(a), revision(b)], { codes: [1] });
      const sha = code ? "" : stdout.toString("utf8").trim().split("\n")[0];
      return SHA.test(sha) ? sha : null;
    });
  }

  async log(base, head, { details = false, paths: only = [] } = {}) {
    const fmt = details ? `--format=%x00${MARK}%x00%H%x00%aE%x00%at%x00%P%x00%B` : `--format=%x00${MARK}%x00%H%x00%aE%x00%at`;
    const limit = [...new Set(Array.from(only || [], repoPath))].map(p => `:(literal)${p}`);
    const { stdout } = await this.run(["log", "--no-merges", "--topo-order", "--reverse", "--name-status", "-z", "-M", "--no-color", "--no-show-signature", fmt, `${revision(base)}..${revision(head)}`, "--", ...limit], { maxBuffer: LARGE });
    return parseLog(stdout.toString("utf8"), details);
  }

  async markdownLog({ base = null, head = "HEAD", since = 0, max = 2000 } = {}) {
    const count = Number.isSafeInteger(max) && max > 0 ? Math.min(max, 20000) : 2000;
    const rev = revision(head), from = base ? revision(base) : "";
    return this._withHeadRing("markdownLog", rev, `${from}\0${since}\0${count}`, async sha => {
      const after = Number.isSafeInteger(since) && since > 0 ? [`--since=${Math.floor(since / 1000)}`] : [];
      const { stdout } = await this.run(["log", "--no-merges", "--name-status", "-z", "-M", "--no-color", "--no-show-signature", `-n${count + 1}`,
        `--format=%x00${MARK}%x00%H%x00%aE%x00%at%x00%P%x00`, ...after, from ? `${from}..${sha}` : sha, "--", MARKDOWN], { maxBuffer: LARGE });
      const commits = parseLog(stdout.toString("utf8"), true);
      return [{ commits: commits.slice(0, count).reverse(), more: commits.length > count }, stdout.length];
    });
  }

  async graph(base, head) {
    const { stdout } = await this.run(["rev-list", "--parents", "--topo-order", `${revision(base, false)}..${revision(head, false)}`, "--"], { maxBuffer: LARGE });
    const graph = new Map();
    for (const line of stdout.toString("utf8").split("\n")) {
      const [sha, ...parents] = line.trim().split(" ");
      if (SHA.test(sha || "")) graph.set(sha, parents.filter(p => SHA.test(p)));
    }
    return graph;
  }

  async folderHistory(folder) {
    const spec = repoPath(folder), prefix = `${spec}/`, found = new Map();
    for (const [p, list] of await this.histories(spec)) if (p.startsWith(prefix)) found.set(p, list);
    return found;
  }

  async histories(spec) {
    return this._withHeadRing("histories", "HEAD", spec, async sha => {
      const fmt = `--format=%x00${MARK}%x00%H%x00%aE%x00%at`, found = new Map();
      const add = (p, e) => { let l = found.get(p); if (!l) found.set(p, (l = [])); l.push(e); };
      const [plain, merges] = await Promise.all([
        this.run(["log", "--no-merges", "--full-history", "--reverse", "--name-status", "-z", "--no-renames", "--no-color", "--no-show-signature", fmt, sha, "--", `:(literal)${spec}`], { maxBuffer: LARGE }),
        this.run(["log", "--merges", "--full-history", "--reverse", "--cc", "--name-only", "-z", "--no-renames", "--no-color", "--no-show-signature", fmt, sha, "--", `:(literal)${spec}`], { maxBuffer: LARGE }),
      ]);
      for (const c of parseLog(plain.stdout.toString("utf8"))) for (const e of c.paths) add(e.path, { sha: c.sha, email: c.email, login: c.login, at: c.at, status: e.status || "" });
      const tokens = merges.stdout.toString("utf8").split("\0");
      for (let i = 0; i < tokens.length; i++) {
        if (tokens[i].replace(/^\n+/, "") !== MARK) continue;
        const [s, email = "", time = ""] = tokens.slice(i + 1, i + 4); i += 3;
        if (!SHA.test(s || "")) throw unexpected("log");
        const changed = new Set();
        while (i + 1 < tokens.length && tokens[i + 1].replace(/^\n+/, "") !== MARK) { const name = tokens[i + 1].replace(/^\n+/, ""); if (name) changed.add(name); i++; }
        for (const p of changed) add(p, { sha: s, email, login: loginFromEmail(email), at: /^\d+$/.test(time) ? Number(time) * 1000 : 0, status: "merge" });
      }
      for (const l of found.values()) l.sort((a, b) => a.at - b.at);
      return [found, plain.stdout.length + merges.stdout.length];
    });
  }

  async changes(base, head, { firstParent = false, merges = false } = {}) {
    const from = base ? revision(base) : "", to = revision(head);
    const mode = firstParent && merges ? "fpm" : firstParent ? "fp" : merges ? "m" : "";
    const modeFlags = firstParent && merges ? ["--first-parent", "-m"] : firstParent ? ["--first-parent", "--no-merges"] : merges ? ["-m"] : ["--no-merges"];
    return this._withHeadRing("changes", to, mode ? `${from}\0${mode}` : from, async sha => {
      const { stdout } = await this.run(["log", ...modeFlags, "--topo-order", "--reverse", "--diff-filter=ADR", "-M", `-l${RENAME_LIMIT}`, "--raw", "--no-abbrev", "-z",
        "--no-color", "--no-show-signature", `--format=%x00${MARK}%x00%H%x00%aE%x00%at`, from ? `${from}..${sha}` : sha, "--"], { maxBuffer: 4 * LARGE });
      return [parseRawLog(stdout.toString("utf8")), stdout.length];
    });
  }

  async renames(base, head) { return movesOf(await this.changes(base, head)); }

  async upstream() {
    const { code, stdout } = await this.run(["rev-parse", "--verify", "--quiet", "@{upstream}^{commit}"], { codes: [1, 128] });
    const sha = code ? "" : stdout.toString("utf8").trim();
    return SHA.test(sha) ? sha : null;
  }

  async reachable(base, head) {
    const { stdout } = await this.run(["rev-list", "--no-merges", base ? `${revision(base)}..${revision(head)}` : revision(head), "--"], { maxBuffer: LARGE });
    return new Set(stdout.toString("utf8").split("\n").map(l => l.trim()).filter(s => SHA.test(s)));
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

  async fileLog(p, limit = 60) {
    const file = repoPath(p), count = Number.isSafeInteger(limit) ? Math.min(200, Math.max(1, limit)) : 60;
    const common = ["log", "--follow", `-n${count}`, "-M", "-z", "--no-color", "--no-show-signature"];
    const [names, stats] = await Promise.all([
      this.run([...common, "--name-status", `--format=%x00${MARK}%x00%H%x00%aE%x00%at%x00%s%x00%b`, "--", file], { maxBuffer: LARGE }),
      this.run([...common, "--numstat", `--format=%x00${MARK}%x00%H`, "--", file], { maxBuffer: LARGE }),
    ]);
    const commits = parseFileLog(names.stdout.toString("utf8")), counts = parseNumstat(stats.stdout.toString("utf8"));
    for (const c of commits) Object.assign(c, counts.get(c.sha) || { added: 0, removed: 0 });
    return commits;
  }

  async noteLog(p, limit = 200, { moves = null } = {}) {
    const file = repoPath(p), count = Number.isSafeInteger(limit) ? Math.min(500, Math.max(1, limit)) : 200;
    const chain = moveChain(moves), chainKey = chain ? chain.map(m => `${m.sha}:${m.from}>${m.to}`).join("\0") : "follow";
    const fmt = `--format=%x00${MARK}%x00%H%x00%aE%x00%at%x00%P%x00%B`;
    return this._withHeadRing("noteLog", "HEAD", `${file}\0${count}\0${chainKey}`, async sha => {
      if (!chain) {
        const { stdout } = await this.run(["log", "--follow", "--no-merges", `-n${count}`, "-M", "--name-status", "-z", "--no-color", "--no-show-signature", fmt, sha, "--", file], { maxBuffer: LARGE });
        return [parseLog(stdout.toString("utf8"), true).reverse(), stdout.length];
      }
      const newest = [];
      let cur = file, rev = sha, rem = count, bytes = 0;
      for (let step = 0; step < NOTE_LOG_MAX_STEPS && rem > 0; step++) {
        const { stdout } = await this.run(["log", "--no-merges", `-n${rem}`, "-M", "--name-status", "-z", "--no-color", "--no-show-signature", fmt, rev, "--", `:(literal)${cur}`], { maxBuffer: LARGE });
        bytes += stdout.length;
        const commits = parseLog(stdout.toString("utf8"), true);
        newest.push(...commits); rem -= commits.length;
        const oldest = commits.at(-1), entry = oldest?.paths.find(item => item.path === cur);
        if (rem <= 0 || entry?.status !== "A" || !oldest.parents.length) break;
        const move = chain.find(item => item.to === cur && item.sha === oldest.sha);
        if (!move) break;
        entry.status = "R"; entry.oldPath = move.from; rev = oldest.parents[0]; cur = move.from;
      }
      return [newest.reverse(), bytes];
    });
  }

  async diff(base, head, only = []) {
    const list = [...new Set(Array.from(only || [], repoPath))];
    const { stdout } = await this.run(["diff", "--raw", "--no-abbrev", "-z", "-M", "--no-ext-diff", "--no-textconv", "--no-color", revision(base), revision(head), "--", ...list.map(p => `:(literal)${p}`)], { maxBuffer: LARGE });
    return parseRaw(stdout.toString("utf8"));
  }

  async diffTree(fromSha, toSha, { only = [] } = {}) {
    const list = [...new Set(Array.from(only || [], repoPath))];
    const args = ["diff-tree", "-r", "--raw", "--no-abbrev", "-z", "-M", "--no-color", revision(fromSha), revision(toSha), "--", ...list.map(p => `:(literal)${p}`)];
    const { stdout } = await this.run(args, { maxBuffer: LARGE });
    return parseRaw(stdout.toString("utf8"));
  }

  async ancestry(base, head) {
    const from = revision(base, false), to = revision(head, false);
    const { stdout } = await this.run(["log", "--ancestry-path", "--topo-order", "-z", "--no-color", "--no-show-signature", "--format=%H %P", `${from}..${to}`, "--"], { maxBuffer: LARGE });
    const parents = new Map();
    for (const entry of stdout.toString("utf8").split("\0")) {
      const [sha, ...rest] = entry.trim().split(" ");
      if (SHA.test(sha || "")) parents.set(sha, rest.filter(p => SHA.test(p)));
    }
    const chain = [], seen = new Set();
    let cur = to;
    while (cur && cur !== from && parents.has(cur) && !seen.has(cur)) {
      seen.add(cur); chain.push(cur);
      cur = parents.get(cur).find(p => p === from || parents.has(p));
    }
    return cur === from ? chain.reverse() : [];
  }

  _ensureBatchWorker() {
    if (this._batch && !this._batch.dead) return this._batch;
    this.ready();
    const child = this.spawn(this.gitPath, this.argv(["cat-file", "--batch"]), { env: gitEnv(), windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    this.children.add(child);
    const worker = { child, queue: [], pending: null, body: null, dead: false, idle: null };
    const killWorker = err => {
      if (worker.dead) return;
      worker.dead = true;
      clearTimeout(worker.idle);
      this.children.delete(child);
      if (this._batch === worker) this._batch = null;
      try { child.kill(); } catch {}
      const pending = worker.queue.splice(0);
      if (worker.body?.req) pending.unshift(worker.body.req);
      worker.body = null;
      for (const req of pending) req.reject(err || disposedError());
    };
    const armIdle = () => {
      clearTimeout(worker.idle);
      if (!worker.queue.length && !worker.body) {
        worker.idle = setTimeout(() => killWorker(null), BATCH_IDLE_MS);
        worker.idle?.unref?.();
      }
    };
    const take = chunk => {
      const data = worker.pending ? Buffer.concat([worker.pending, chunk]) : chunk;
      worker.pending = null;
      let at = 0;
      while (at < data.length) {
        if (worker.body) {
          const b = worker.body, n = Math.min(b.remaining, data.length - at);
          if (b.keep) b.parts.push(data.subarray(at, at + n));
          b.remaining -= n; at += n;
          if (!b.remaining) {
            worker.body = null;
            b.req.resolve(b.type === "blob" && b.keep ? Buffer.concat(b.parts).subarray(0, b.size) : null);
            armIdle();
          }
          continue;
        }
        const nl = data.indexOf(10, at);
        if (nl < 0) { worker.pending = data.subarray(at); return; }
        const header = data.toString("utf8", at, nl); at = nl + 1;
        const req = worker.queue.shift();
        if (!req) continue;
        if (/ (?:missing|ambiguous)$/.test(header)) { req.resolve(null); armIdle(); continue; }
        const m = /^([0-9a-f]{40}|[0-9a-f]{64}) (\S+) (\d+)$/.exec(header);
        if (!m) { killWorker(unexpected("cat-file")); return; }
        const size = Number(m[3]);
        worker.body = { req, type: m[2], size, remaining: size + 1, keep: m[2] === "blob" && size <= this.maxBlob, parts: [] };
      }
    };
    child.stdout.on("data", take);
    child.stdin.on("error", () => {});
    child.on("error", err => killWorker(gitFailure("cat-file", err)));
    child.on("close", () => killWorker(gitFailure("cat-file", { code: 1 })));
    worker.close = () => killWorker(disposedError());
    this._batch = worker;
    return worker;
  }

  readBlob(spec) {
    const valid = blobSpec(spec);
    const worker = this._ensureBatchWorker();
    clearTimeout(worker.idle);
    return new Promise((resolve, reject) => {
      worker.queue.push({ resolve, reject });
      worker.child.stdin.write(`${valid}\n`);
    });
  }

  async readBlobs(specs) {
    const list = [...new Set(Array.from(specs || [], blobSpec))];
    const out = new Map();
    if (!list.length) return out;
    const buffers = await Promise.all(list.map(s => this.readBlob(s)));
    list.forEach((s, i) => out.set(s, buffers[i]));
    return out;
  }

  blobs(specs, { check = false, signal = null, maxBytes = null } = {}) {
    return new Promise((resolve, reject) => {
      let list;
      try { this.ready(); list = [...new Set(Array.from(specs || [], blobSpec))]; } catch (error) { reject(error); return; }
      if (signal?.aborted) { reject(abortedError()); return; }
      const results = new Map();
      if (!list.length) { resolve(results); return; }
      let child;
      try { child = this.spawn(this.gitPath, this.argv(["cat-file", check ? "--batch-check" : "--batch", "--buffer"]), { env: gitEnv(), windowsHide: true, stdio: ["pipe", "pipe", "pipe"] }); }
      catch (error) { reject(gitFailure("cat-file", error)); return; }
      this.children.add(child);
      let index = 0, pending = null, body = null, stderr = "", settled = false, timer = null, release = () => {};
      const finish = error => {
        if (settled) return; settled = true; clearTimeout(timer); this.children.delete(child); this.streams.delete(finish); release();
        if (error) { try { child.kill(); } catch {} reject(error); } else resolve(results);
      };
      this.streams.add(finish);
      release = onAbort(signal, () => finish(abortedError()));
      const arm = () => { clearTimeout(timer); timer = setTimeout(() => finish(gitFailure("cat-file", { timedOut: true, killed: true }, stderr)), this.timeout); };
      const head = Number.isSafeInteger(maxBytes) && maxBytes >= 0 ? maxBytes : null;
      const closeBody = () => {
        const { spec, type, size, keep, parts } = body; body = null; index++;
        if (type !== "blob") results.set(spec, { missing: true });
        else if (head !== null && size > head) results.set(spec, { text: new StringDecoder("utf8").write(Buffer.concat(parts).subarray(0, head)), truncated: true, size });
        else results.set(spec, keep ? { text: Buffer.concat(parts).subarray(0, size).toString("utf8") } : { tooLarge: true, size });
      };
      const take = chunk => {
        const data = pending ? Buffer.concat([pending, chunk]) : chunk; pending = null;
        let at = 0;
        while (at < data.length) {
          if (body) {
            const count = Math.min(body.remaining, data.length - at);
            const wanted = head !== null && body.size > head ? Math.max(0, Math.min(count, head - body.kept)) : count;
            if (body.keep && wanted) { body.parts.push(data.subarray(at, at + wanted)); body.kept += wanted; }
            body.remaining -= count; at += count;
            if (!body.remaining) closeBody();
            continue;
          }
          const nl = data.indexOf(10, at);
          if (nl < 0) { pending = data.subarray(at); if (pending.length > 65536) throw unexpected("cat-file"); return; }
          const header = data.toString("utf8", at, nl); at = nl + 1;
          if (index >= list.length) throw unexpected("cat-file");
          const spec = list[index];
          if (/ (?:missing|ambiguous)$/.test(header)) { results.set(spec, { missing: true }); index++; continue; }
          const m = /^([0-9a-f]{40}|[0-9a-f]{64}) (\S+) (\d+)$/.exec(header);
          if (!m) throw unexpected("cat-file");
          const type = m[2], size = Number(m[3]);
          if (check) { results.set(spec, type === "blob" ? { present: true, size, id: m[1] } : { missing: true }); index++; continue; }
          body = { spec, type, size, remaining: size + 1, keep: type === "blob" && (size <= this.maxBlob || (head !== null && size > head)), parts: [], kept: 0 };
        }
      };
      child.stdout.on("data", chunk => { if (settled) return; arm(); try { take(chunk); } catch (error) { finish(error); } });
      child.stderr?.on("data", chunk => { if (stderr.length < 4096) stderr += chunk.toString("utf8"); });
      child.on("error", error => finish(gitFailure("cat-file", error, stderr)));
      child.on("close", (code, sig) => {
        if (this.disposed) finish(disposedError());
        else if (index < list.length || body) finish(gitFailure("cat-file", { code: Number.isInteger(code) && code ? code : null, signal: sig || null }, stderr));
        else finish();
      });
      child.stdin.on("error", () => {});
      arm(); child.stdin.end(`${list.join("\n")}\n`);
    });
  }

  async dayIndex({ since = 0, until = 0, head = "HEAD", exclude = STORE_EXCLUDES } = {}) {
    const rev = revision(head), skip = [...new Set(Array.from(exclude || [], excludePathspec))];
    return this._withHeadRing("dayIndex", rev, `${since}\0${until}\0${skip.join(",")}`, async sha => {
      const { stdout } = await this.run(["log", "--no-merges", "--full-history", "--no-color", "--no-show-signature", "--format=%H %at", ...windowArgs(since, until), sha, "--", MARKDOWN, ...skip], { maxBuffer: LARGE });
      const out = [];
      for (const line of stdout.toString("utf8").split("\n")) {
        const m = /^([0-9a-f]{40}|[0-9a-f]{64}) (\d+)$/.exec(line.trim());
        if (m) out.push({ sha: m[1], at: Number(m[2]) * 1000 });
      }
      return [out, stdout.length];
    });
  }

  _streamGit(args, { stdinText = "", signal = null, perfName = "log", onText, onEnd, onDrainReady = null }) {
    return new Promise((resolve, reject) => {
      let child;
      try { child = this.spawn(this.gitPath, args, { env: gitEnv(), windowsHide: true, stdio: [stdinText ? "pipe" : "ignore", "pipe", "pipe"] }); }
      catch (error) { reject(gitFailure("log", error)); return; }
      this.children.add(child);
      if (stdinText) { child.stdin.on("error", () => {}); child.stdin.end(stdinText); }
      const started = Date.now(), decoder = new StringDecoder("utf8"), queue = [];
      let queued = 0, paused = false, working = false, exit = null, settled = false, timer = null, stderr = "", slice = Date.now(), release = () => {};
      const finish = (error, result) => {
        if (settled) return;
        settled = true; clearTimeout(timer); this.children.delete(child); this.streams.delete(finish); release();
        if (this.logger) {
          this.logger.perf?.(`git.${perfName}`, Date.now() - started);
          if (error && !this.disposed && error.code !== "ORBIT_GIT_DISPOSED") this.logger.warn?.("git.failed", { command: perfName, code: error.code ?? null, signal: error.signal ?? null });
        }
        if (error) { try { child.kill(); } catch {} reject(this.disposed ? disposedError() : error); }
        else resolve(result);
      };
      this.streams.add(finish);
      release = onAbort(signal, () => finish(abortedError()));
      const arm = () => { clearTimeout(timer); if (!settled && !paused) timer = setTimeout(() => finish(gitFailure("log", { timedOut: true, killed: true }, stderr)), this.timeout); };
      const pace = async () => { if (Date.now() - slice >= PATCH_SLICE) { await yieldTurn(); slice = Date.now(); } if (!paused && !exit) arm(); };
      const pump = async () => {
        if (working || settled) return;
        working = true;
        try {
          while (!settled && (queue.length || (onDrainReady && onDrainReady.has()))) {
            if (onDrainReady && onDrainReady.has()) { clearTimeout(timer); await onDrainReady.next(); slice = Date.now(); await pace(); continue; }
            const chunk = queue.shift(); queued -= chunk.length;
            onText(decoder.write(chunk));
            await pace();
            if (paused && queued < PATCH_QUEUE / 4 && !settled) { paused = false; child.stdout.resume(); arm(); }
          }
          if (!settled && exit) {
            if (this.disposed) { finish(disposedError()); return; }
            if (exit.code !== 0) { finish(gitFailure("log", { code: exit.code, signal: exit.signal, killed: false }, stderr)); return; }
            onText(decoder.end());
            const result = onEnd();
            if (onDrainReady) while (!settled && onDrainReady.has()) { clearTimeout(timer); await onDrainReady.next(); slice = Date.now(); await pace(); }
            finish(null, result);
          }
        } catch (error) { finish(error); } finally { working = false; }
        if (!settled && (queue.length || (onDrainReady && onDrainReady.has()) || exit)) void pump();
      };
      child.stdout.on("data", chunk => {
        if (settled) return;
        queue.push(chunk); queued += chunk.length;
        if (queued > PATCH_QUEUE && !paused) { paused = true; child.stdout.pause(); clearTimeout(timer); } else arm();
        void pump();
      });
      child.stderr?.on("data", chunk => { if (stderr.length < 4096) stderr += chunk.toString("utf8"); });
      child.on("error", error => finish(gitFailure("log", error, stderr)));
      child.on("close", (code, sig) => { exit = { code: Number.isInteger(code) ? code : sig ? null : 0, signal: sig || null }; clearTimeout(timer); void pump(); });
      arm();
    });
  }

  patchLog({ since = 0, until = 0, head = "HEAD", commits = null, exclude = STORE_EXCLUDES, signal = null } = {}, onCommit) {
    let args, listed = null;
    try {
      this.ready();
      if (signal?.aborted) return Promise.reject(abortedError());
      if (typeof onCommit !== "function") throw new TypeError("patchLog needs a callback.");
      if (commits !== null) listed = [...new Set(Array.from(commits || [], s => revision(s, false)))];
      const skip = [...new Set(Array.from(exclude || [], excludePathspec))];
      const flags = ["-p", "-U0", "-M", `-l${RENAME_LIMIT}`, "--full-index", "--no-merges", "--no-color", "--no-ext-diff", "--no-textconv", "--no-show-signature", "--src-prefix=a/", "--dst-prefix=b/", `--format=%x00${MARK}%x00%H%x00%aE%x00%at%x00%B%x00`];
      args = this.argv(listed ? ["log", "--no-walk", "--stdin", ...flags, "--", MARKDOWN, ...skip] : ["log", ...flags, "--full-history", ...windowArgs(since, until), revision(head), "--", MARKDOWN, ...skip]);
    } catch (error) { return Promise.reject(error); }
    if (listed && !listed.length) return Promise.resolve({ commits: 0 });

    const ready = [];
    let count = 0, partial = "", cutting = false, header = null, commit = null, file = null, hunk = null;
    const closeFile = () => {
      if (file && commit) {
        const { kept: _k, ...entry } = file;
        if (!entry.path) entry.path = entry.oldPath || "";
        if (entry.status === "A") entry.oldPath = "";
        else if (entry.status !== "R") entry.oldPath = entry.path;
        if (entry.path) commit.files.push(entry);
      }
      file = null; hunk = null;
    };
    const closeCommit = () => { closeFile(); if (commit) { ready.push(commit); count++; } commit = null; };
    const keepLine = (list, text, cut) => { if (cut) file.cut = (file.cut || 0) + 1; if (file.kept >= PATCH_LINES) { file.dropped = (file.dropped || 0) + 1; return; } file.kept++; list.push(text); };
    const startHeader = f => {
      if (!SHA.test(f[2] || "")) throw unexpected("log");
      commit = { sha: f[2], email: f[3] || "", login: loginFromEmail(f[3] || ""), at: /^\d+$/.test(f[4] || "") ? Number(f[4]) * 1000 : 0, message: (f[5] || "").slice(0, 65536), files: [] };
    };
    const line = (text, cut) => {
      if (header !== null) {
        header += `\n${text}`;
        if (header.length > PATCH_HEADER) throw unexpected("log");
        const f = header.split("\0");
        if (f.length >= 7) { header = null; startHeader(f); }
        return;
      }
      if (text.startsWith(`\0${MARK}\0`)) { closeCommit(); const f = text.split("\0"); if (f.length >= 7) startHeader(f); else header = text; return; }
      if (!commit) return;
      if (hunk && (hunk.removedLeft > 0 || hunk.addedLeft > 0)) {
        const s = text[0];
        if (s === "-" && hunk.removedLeft > 0) { hunk.removedLeft--; keepLine(hunk.entry.removed, text.slice(1), cut); return; }
        if (s === "+" && hunk.addedLeft > 0) { hunk.addedLeft--; keepLine(hunk.entry.added, text.slice(1), cut); return; }
        if (s === "\\" || s === " ") return;
        hunk = null;
      }
      if (text.startsWith("\\")) return;
      if (text.startsWith("diff --git ")) { closeFile(); file = { path: diffGitPath(text.slice(11)), oldPath: "", status: "M", hunks: [], kept: 0 }; return; }
      if (!file) return;
      const m = HUNK.exec(text);
      if (m) { const entry = { start: Number(m[3]), oldStart: Number(m[1]), removed: [], added: [] }; file.hunks.push(entry); hunk = { entry, removedLeft: m[2] === undefined ? 1 : Number(m[2]), addedLeft: m[4] === undefined ? 1 : Number(m[4]) }; return; }
      if (text.startsWith("new file mode")) file.status = "A";
      else if (text.startsWith("deleted file mode")) file.status = "D";
      else if (text.startsWith("rename from ")) { file.status = "R"; file.oldPath = unquote(text.slice(12)); }
      else if (text.startsWith("rename to ")) { file.status = "R"; file.path = unquote(text.slice(10)); }
      else if (text.startsWith("index ")) { const b = /^index ([0-9a-f]{40,64})\.\.([0-9a-f]{40,64})(?: |$)/.exec(text); if (b) { file.oldBlob = zero(b[1]); file.newBlob = zero(b[2]); } }
      else if (text.startsWith("Binary files ") || text.startsWith("GIT binary patch")) file.binary = true;
      else if (text.startsWith("--- ")) { const p = headerPath(text.slice(4), "a/"); if (p && file.status !== "R") file.oldPath = p; if (p && !file.path) file.path = p; }
      else if (text.startsWith("+++ ")) { const p = headerPath(text.slice(4), "b/"); if (p) file.path = p; else if (file.status !== "R") file.status = "D"; }
    };
    return this._streamGit(args, {
      stdinText: listed ? `${listed.join("\n")}\n` : "", signal, perfName: "log-patch",
      onDrainReady: { has: () => ready.length > 0, next: () => onCommit(ready.shift()) },
      onText(text) {
        let at = 0;
        while (at < text.length) {
          const nl = text.indexOf("\n", at), end = nl < 0 ? text.length : nl;
          if (!cutting) {
            partial += text.slice(at, end);
            if (partial.length > PATCH_LINE + 1) {
              if (header === null && partial.charCodeAt(0) !== 0) { partial = partial.slice(0, PATCH_LINE + 1); cutting = true; }
              else if (partial.length > PATCH_HEADER) throw unexpected("log");
            }
          }
          if (nl < 0) break;
          const val = header === null && partial.endsWith("\r") ? partial.slice(0, -1) : partial, wasCut = cutting;
          partial = ""; cutting = false; at = nl + 1;
          line(val, wasCut);
        }
      },
      onEnd() {
        if (header !== null) throw unexpected("log");
        if (partial) { const v = partial; partial = ""; line(v, cutting); }
        closeCommit();
        return { commits: count };
      },
    });
  }

  fileEvents({ since = 0, until = 0, head = "HEAD", exclude = STORE_EXCLUDES, signal = null } = {}) {
    let args;
    try {
      this.ready();
      if (signal?.aborted) return Promise.reject(abortedError());
      const skip = [...new Set(Array.from(exclude || [], excludePathspec))];
      args = this.argv(["log", "--no-merges", "--full-history", "--date-order", "--reverse", "--diff-filter=ADR", "-M", `-l${RENAME_LIMIT}`, "--raw", "--no-abbrev", "-z",
        "--no-color", "--no-show-signature", `--format=%x00${MARK}%x00%H%x00%aE%x00%at`, ...windowArgs(since, until), revision(head), "--", ...skip]);
    } catch (error) { return Promise.reject(error); }
    const commits = [];
    let pending = "", current = null, expected = null;
    const pushToken = raw => {
      if (expected) {
        expected.buf.push(raw);
        if (expected.buf.length < expected.need) return;
        const { kind, buf } = expected; expected = null;
        if (kind === "commit") {
          if (!SHA.test(buf[0] || "")) throw unexpected("log");
          current = { sha: buf[0], email: buf[1] || "", login: loginFromEmail(buf[1] || ""), at: /^\d+$/.test(buf[2] || "") ? Number(buf[2]) * 1000 : 0, changes: [] };
          commits.push(current);
        } else {
          const { m, two } = kind, first = buf[0], second = two ? buf[1] : "";
          if (!current || !first || second === undefined || (two && !second)) throw unexpected("log");
          const letter = m[5] === "C" ? "A" : m[5];
          if ("ADR".includes(letter)) current.changes.push({ status: letter, path: two ? second : first, oldPath: letter === "A" ? "" : first, oldBlob: letter === "A" ? "" : zero(m[3]), newBlob: letter === "D" ? "" : zero(m[4]) });
        }
        return;
      }
      const token = raw.replace(/^\n+/, "");
      if (!token) return;
      if (token === MARK) { expected = { kind: "commit", need: 3, buf: [] }; return; }
      const m = /^:(\d{6}) (\d{6}) ([0-9a-f]{40,64}) ([0-9a-f]{40,64}) ([ACDMRTUXB])\d*$/.exec(token);
      if (!m || !current) throw unexpected("log");
      const two = "RC".includes(m[5]);
      expected = { kind: { m, two }, need: two ? 2 : 1, buf: [] };
    };
    return this._streamGit(args, {
      signal, perfName: "file-events",
      onText(text) {
        let from = 0;
        while (from < text.length) {
          const nul = text.indexOf("\0", from);
          if (nul < 0) { pending += text.slice(from); if (pending.length > PATCH_HEADER) throw unexpected("log"); break; }
          const token = pending + text.slice(from, nul); pending = ""; pushToken(token); from = nul + 1;
        }
      },
      onEnd() {
        if (pending) { pushToken(pending); pending = ""; }
        if (expected) throw unexpected("log");
        return commits;
      },
    });
  }

  async ignored(p) { return (await this.run(["check-ignore", "-q", "--", `./${repoPath(p)}`], { codes: [1] })).code === 0; }

  async addedFiles({ since = 0, until = 0, head = "HEAD", exclude = STORE_EXCLUDES } = {}) {
    const skip = [...new Set(Array.from(exclude || [], excludePathspec))];
    const { stdout } = await this.run(["log", "--no-merges", "--full-history", "--diff-filter=A", "-M", `-l${RENAME_LIMIT}`, "--name-only", "-z", "--no-color", "--no-show-signature",
      `--format=%x00${MARK}%x00%H%x00%aE%x00%at%x00`, ...windowArgs(since, until), revision(head), "--", ":(exclude,glob,icase)**/*.md", ...skip], { maxBuffer: 4 * LARGE });
    const tokens = stdout.toString("utf8").split("\0"), out = [];
    let cur = null;
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i].replace(/^\n+/, "");
      if (!token) continue;
      if (token === MARK) {
        const [sha, email = "", time = ""] = tokens.slice(i + 1, i + 4); i += 3;
        if (!SHA.test(sha || "")) throw unexpected("log");
        cur = { sha, email, login: loginFromEmail(email), at: /^\d+$/.test(time) ? Number(time) * 1000 : 0, paths: [] };
        out.push(cur); continue;
      }
      if (cur && !/\.md$/i.test(token)) cur.paths.push(token);
    }
    return out.filter(c => c.paths.length);
  }

  async blame(rev, p, lines) {
    const target = revision(rev), file = repoPath(p);
    const wanted = [...new Set(Array.from(lines || [], Number).filter(l => Number.isSafeInteger(l) && l > 0))].sort((a, b) => a - b);
    const result = new Map();
    if (!wanted.length) return result;
    let ranges = [];
    for (const l of wanted) { const last = ranges.at(-1); if (last && l === last[1] + 1) last[1] = l; else ranges.push([l, l]); }
    if (ranges.length > MAX_RANGES) ranges = [[wanted[0], wanted.at(-1)]];
    const { stdout } = await this.run(["blame", "--porcelain", "--no-textconv", ...ranges.flatMap(([a, b]) => ["-L", `${a},${b}`]), target, "--", file], { maxBuffer: LARGE });
    const owners = new Map(), emails = new Map();
    let cur = null;
    for (const line of stdout.toString("utf8").split("\n")) {
      if (line.startsWith("\t")) continue;
      const h = /^([0-9a-f]{40}|[0-9a-f]{64}) \d+ (\d+)(?: \d+)?$/.exec(line);
      if (h) { cur = h[1]; owners.set(Number(h[2]), cur); }
      else if (cur && line.startsWith("author-mail ")) emails.set(cur, line.slice(12).trim().replace(/^<|>$/g, ""));
    }
    for (const l of wanted) { const sha = owners.get(l); if (sha) { const email = emails.get(sha) || ""; result.set(l, { sha, email, login: loginFromEmail(email) }); } }
    return result;
  }

  dispose() {
    this.disposed = true;
    this._batch?.close?.();
    this._batch = null;
    for (const finish of [...this.streams]) finish(disposedError());
    for (const child of this.children) { try { child.kill(); } catch {} }
    this.children.clear();
  }
}

const systemClock = Object.freeze({ setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: id => clearTimeout(id), now: () => Date.now() });
const signatureRegistry = () => (globalThis[HEAD_SIGNATURES_KEY] ||= new Map());
const rememberHeadState = (root, state, at) => { const e = signatureRegistry().get(root) || {}; signatureRegistry().set(root, { ...e, value: state.signature, sha: state.sha, at }); };

async function headSignature(root, { maxAgeMs = HEAD_SIGNATURE_MAX_AGE_MS, fs: files = fs, now = Date.now } = {}) {
  if (typeof root !== "string" || !root) return "";
  const reg = signatureRegistry(), entry = reg.get(root);
  if (entry?.value !== undefined && now() - entry.at <= maxAgeMs) return entry.value;
  if (entry?.pending) return entry.pending;
  const pending = readHeadState(root, headIo(files)).then(s => { rememberHeadState(root, s, now()); return s.signature; })
    .finally(() => { const cur = reg.get(root); if (cur?.pending === pending) delete cur.pending; });
  reg.set(root, { ...entry, pending });
  return pending;
}

function watchHead({ root, fs: files = fs, interval = HEAD_POLL_ACTIVE_MS, onChange, app = null, bus = null, timers = null }) {
  const period = Number.isFinite(interval) && interval >= HEAD_POLL_MIN_MS ? interval : HEAD_POLL_ACTIVE_MS;
  const shared = files === fs && !timers ? (globalThis[HEAD_WATCHERS_KEY] ||= new Map()) : null;
  let watcher = shared?.get(root);
  if (!watcher) {
    const created = headPoller({ root, files, clock: timers || systemClock, onStop: () => { if (shared?.get(root) === created) shared.delete(root); } });
    watcher = created;
    shared?.set(root, watcher);
  }
  watcher.attach({ app, bus });
  return watcher.subscribe(onChange, period);
}

function headPoller({ root, files, clock, onStop }) {
  const io = headIo(files), subscribers = new Map(), announced = new Set(), detachers = [], outsideTimers = new Set();
  const channels = new Set(), apps = new Set();
  let stopped = false, busy = false, again = false, last = null, lastSha = "", timer = null, fsDebounce = null;
  let base = HEAD_POLL_ACTIVE_MS, period = HEAD_POLL_ACTIVE_MS, quietSince = clock.now(), publishTo = null;

  const recalcBase = () => {
    let min = HEAD_POLL_ACTIVE_MS;
    for (const w of subscribers.values()) if (w < min) min = w;
    base = min;
    if (period > Math.max(HEAD_POLL_IDLE_MS, base) || period < base) period = base;
  };
  const remember = sha => {
    if (!sha) return;
    announced.delete(sha); announced.add(sha);
    if (announced.size > HEAD_ANNOUNCED_KEPT) announced.delete(announced.values().next().value);
  };
  const connect = () => {
    if (publishTo || stopped) return;
    const found = [...channels, ...[...apps].map(a => a?.[CHANGE_BUS_KEY])].find(c => typeof c?.subscribe === "function" && typeof c?.publish === "function");
    if (!found) return;
    publishTo = found;
    detachers.push(found.subscribe("git.head", detail => { if (detail?.after && announced.has(detail.after)) return; remember(detail?.after); wake(); }));
  };
  const hidden = () => { try { return typeof document !== "undefined" && document.hidden === true && last !== null; } catch { return false; } };
  const schedule = () => {
    if (timer !== null) clock.clearTimeout(timer);
    timer = null;
    if (stopped) return;
    period = clock.now() - quietSince >= HEAD_POLL_IDLE_AFTER_MS ? Math.min(Math.max(period * 2, base), Math.max(HEAD_POLL_IDLE_MS, base)) : base;
    timer = clock.setTimeout(() => { timer = null; void tick(false); }, period);
    timer?.unref?.();
  };
  const publishOutside = move => {
    if (!publishTo || !move.after) return;
    const id = clock.setTimeout(() => {
      outsideTimers.delete(id);
      if (stopped || announced.has(move.after)) return;
      remember(move.after);
      try { publishTo.publish("git.head", { before: move.before, after: move.after, own: false }); } catch {}
    }, HEAD_OUTSIDE_GRACE_MS);
    outsideTimers.add(id);
  };
  const tick = async woken => {
    if (stopped) return;
    connect();
    if (busy) { again = true; return; }
    if (!woken && hidden()) { schedule(); return; }
    busy = true;
    try {
      const state = await readHeadState(root, io, { gitFallback: files === fs });
      if (stopped) return;
      if (files === fs) rememberHeadState(root, state, clock.now());
      const changed = last !== null && state.signature !== last, before = lastSha;
      last = state.signature; lastSha = state.sha;
      if (changed) {
        quietSince = clock.now(); period = base;
        const move = Object.freeze({ before, after: state.sha, own: false });
        for (const fn of [...subscribers.keys()]) { try { const r = fn?.(move); if (typeof r?.catch === "function") r.catch(() => {}); } catch {} }
        if (state.sha && state.sha !== before) publishOutside(move);
      }
    } catch { schedule(); return; } finally { busy = false; }
    if (again && !stopped) { again = false; void tick(true); return; }
    schedule();
  };
  const wake = () => { if (stopped) return; quietSince = clock.now(); period = base; void tick(true); };
  const listening = typeof document !== "undefined" && typeof document.addEventListener === "function";
  const visible = () => { if (!document.hidden) wake(); };
  if (listening) document.addEventListener("visibilitychange", visible);

  if (files === fs && typeof fs.watch === "function") {
    void resolveGitDirs(root, io).then(dirs => {
      if (!dirs || stopped) return;
      const trigger = () => {
        if (stopped || fsDebounce !== null) return;
        fsDebounce = clock.setTimeout(() => { fsDebounce = null; wake(); }, 250);
        fsDebounce?.unref?.();
      };
      for (const watchPath of new Set([dirs.dir, paths.join(dirs.commonDir, "refs", "heads")])) {
        try {
          const w = fs.watch(watchPath, { persistent: false }, trigger);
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
      subscribers.set(listener, wanted);
      recalcBase();
      if (!busy) schedule();
      let done = false;
      return () => {
        if (done) return;
        done = true;
        subscribers.delete(listener);
        if (subscribers.size) { recalcBase(); if (!busy) schedule(); return; }
        stopped = true;
        if (timer !== null) clock.clearTimeout(timer);
        if (fsDebounce !== null) clock.clearTimeout(fsDebounce);
        timer = fsDebounce = null;
        for (const id of outsideTimers) clock.clearTimeout(id);
        outsideTimers.clear();
        for (const detach of detachers.splice(0)) { try { detach(); } catch {} }
        onStop?.();
        if (listening) document.removeEventListener("visibilitychange", visible);
      };
    },
  };
}

function getGitClient(appOrCwd, options = {}) {
  const isApp = appOrCwd && typeof appOrCwd === "object" && appOrCwd.vault;
  const repoDir = isApp ? appOrCwd.vault.adapter?.getBasePath?.() || "" : String(appOrCwd || "");
  if (!repoDir) throw new Error("getGitClient requires a vault app or repository directory.");
  const shared = isApp ? require("../runtime/shared").getShared(appOrCwd) : null;
  const pool = shared ? shared.gitClients : (globalThis[Symbol.for("orbit.gitClients.v1")] ||= new Map());
  const key = paths.resolve(repoDir);
  let client = pool.get(key);
  if (client && !client._history.disposed) return client;
  const history = new GitHistory({ root: key, ...options });
  client = {
    _history: history,
    readHead: () => readHeadOid(key),
    readBlob: spec => history.readBlob(spec),
    readBlobs: specs => history.readBlobs(specs),
    diffTree: (fromSha, toSha, opts) => history.diffTree(fromSha, toSha, opts),
    logFile: (p, opts) => history.fileLog(p, opts?.limit),
    config: keys => readGitConfig(key, keys),
    watchHead: (listener, opts = {}) => watchHead({ root: key, onChange: listener, app: isApp ? appOrCwd : null, ...opts }),
    dispose() { if (pool.get(key) === client) pool.delete(key); history.dispose(); },
  };
  pool.set(key, client);
  return client;
}

module.exports = {
  GIT_RESULT_CACHE_MAX_BYTES, GIT_RESULT_ENTRY_MAX_BYTES, HEAD_POLL_ACTIVE_MS, HEAD_POLL_IDLE_MS, HEAD_POLL_IDLE_AFTER_MS,
  HEAD_OUTSIDE_GRACE_MS, HEAD_SIGNATURE_MAX_AGE_MS, GIT_BINARY_MEMO_MS, GitHistory, createGitResultCache, gitBinary,
  resolveGitShim, gitEnv, trustedGit, useGitLogger, watchHead, headSignature, readHeadOid, readGitConfig, getGitClient,
  MOVES_INDEX_VERSION, createMovesIndex, trackMoves, movesOf, parseRawLog, STORE_EXCLUDES,
};
