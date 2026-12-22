"use strict";

const childProcess = require("node:child_process");
const fs = require("node:fs");
const paths = require("node:path");
const { StringDecoder } = require("node:string_decoder");
const { loginFromEmail } = require("../runtime/login");
const { yieldTurn } = require("../runtime/schedule");
const { GIT_BINARY_MEMO_MS, gitBinary, gitEnv, resolveGitShim, trustedGit } = require("./git-binary");

const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const RAW_RE = /^:(\d{6}) (\d{6}) ([0-9a-f]{40,64}) ([0-9a-f]{40,64}) ([ACDMRTUXB])\d*$/;
const HDR_RE = /^([0-9a-f]{40}|[0-9a-f]{64}) (\S+) (\d+)$/;
const MARK = "ORBIT//COMMIT";
const FMT_BASE = `--format=%x00${MARK}%x00%H%x00%aE%x00%at`;
const LOG_CLEAN = ["--no-color", "--no-show-signature"];
const SMALL = 1048576, LARGE = 64 * 1048576, MAX_RANGES = 200, RENAME_LIMIT = 4000, PASTE_MS = 3600000;
const STORE_EXCLUDES = Object.freeze(["Collaboration/**", "collaboration/**"]);
const EMPTY_BLOBS = new Set(["e69de29bb2d1d6434b8b29ae775ad8c2e48c5391", "473a0f4c3be8a93681a267e3b1e9a7dcda1185436fe141f7749120a303721813"]);
const MARKDOWN = ":(glob,icase)**/*.md";
const PATCH_LINES = 20000, PATCH_LINE = 20000, PATCH_QUEUE = 4 * 1048576, PATCH_HEADER = 1048576, PATCH_SLICE = 16;
const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;
const MOVES_INDEX_VERSION = 1;
const GIT_RESULTS_KEY = Symbol.for("orbit.gitHistory.results.v2");
const GIT_RESULT_CACHE_MAX_BYTES = 16 * 1048576, GIT_RESULT_ENTRY_MAX_BYTES = 8 * 1048576;
const HEAD_WATCHERS_KEY = Symbol.for("orbit.gitHistory.headWatchers.v2");
const CHANGE_BUS_KEY = Symbol.for("orbit.changes.v1");
const HEAD_SIGNATURES_KEY = Symbol.for("orbit.gitHistory.headSignatures.v1");
const CONFIG_CACHE_KEY = Symbol.for("orbit.gitHistory.configCache.v1");
const HEAD_POLL_ACTIVE_MS = 2000, HEAD_POLL_IDLE_MS = 16000, HEAD_POLL_IDLE_AFTER_MS = 30000, HEAD_POLL_MIN_MS = 100;
const HEAD_OUTSIDE_GRACE_MS = 1500, HEAD_SIGNATURE_MAX_AGE_MS = 1000, BATCH_IDLE_MS = 30000;

const revision = (v, head = true) => { if ((head && v === "HEAD") || (typeof v === "string" && SHA.test(v))) return v; throw new TypeError("Invalid Git revision."); };
const repoPath = v => {
  if (typeof v !== "string" || !v || v.length > 4096 || /[\0\r\n]/.test(v) || v.startsWith("/") || v.split("/").some(p => !p || p === "." || p === "..")) {
    throw new TypeError("Invalid repository path.");
  }
  return v;
};
const excludePathspec = entry => {
  if (typeof entry !== "string" || !entry || entry.length > 4096 || /[\0\r\n]/.test(entry) || entry.startsWith("/")) throw new TypeError("Invalid exclusion path.");
  const clean = entry.replace(/\/+$/, "");
  if (!clean || clean.split("/").some(p => !p || p === "." || p === "..")) throw new TypeError("Invalid exclusion path.");
  return clean.includes("*") ? `:(exclude)${clean}` : `:(exclude,literal,icase)${clean}`;
};
const blobSpec = v => {
  const at = typeof v === "string" ? v.indexOf(":") : -1;
  if (at < 0) return revision(v, false);
  const rev = v.slice(0, at);
  revision(rev.endsWith("^") ? rev.slice(0, -1) : rev);
  repoPath(v.slice(at + 1));
  return v;
};
const litSpecs = list => [...new Set(Array.from(list || [], repoPath))].map(p => `:(literal)${p}`);
const exclSpecs = list => [...new Set(Array.from(list || [], excludePathspec))];
const statusOf = ch => (ch === "C" ? "A" : "ADMRT".includes(ch) ? ch : "");
const zero = sha => (/^0+$/.test(sha) ? "" : sha);
const isSigpipe = (err, stderr = "") => err?.signal === "SIGPIPE" || err?.code === "EPIPE" || err?.code === 141
  || (Number.isInteger(err?.code) && err.code > 0 && /sigpipe|broken pipe/i.test(String(stderr || "")));
const disposedErr = () => Object.assign(new Error("The Git history reader was disposed."), { code: "ORBIT_GIT_DISPOSED" });
const abortedErr = () => Object.assign(new Error("The Git read was cancelled."), { code: "ORBIT_GIT_ABORTED" });
const isAbort = err => err?.name === "AbortError" || err?.code === "ABORT_ERR";
const unexpected = cmd => new Error(`Unexpected git ${cmd} output.`);
const makeCommit = (sha, email = "", time = "") => {
  if (!SHA.test(sha || "")) throw unexpected("log");
  return { sha, email, login: loginFromEmail(email), at: /^\d+$/.test(time) ? Number(time) * 1000 : 0 };
};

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

function parseRawEntry(m, first, second, full = false) {
  const two = "RC".includes(m[5]);
  if (!first || second === undefined || (two && !second)) throw unexpected(full ? "diff" : "log");
  if (full) {
    const status = statusOf(m[5]), copy = m[5] === "C";
    return status ? { status, path: two ? second : first, oldPath: status === "A" ? "" : first, oldMode: copy ? "000000" : m[1], newMode: m[2], oldBlob: copy ? "" : zero(m[3]), newBlob: zero(m[4]) } : null;
  }
  const letter = m[5] === "C" ? "A" : m[5];
  return "ADR".includes(letter) ? { status: letter, path: two ? second : first, oldPath: letter === "A" ? "" : first, oldBlob: letter === "A" ? "" : zero(m[3]), newBlob: letter === "D" ? "" : zero(m[4]) } : null;
}

function parseMarkLog(text, extraCount, onHead, onToken) {
  const tokens = text.split("\0"), out = [];
  let cur = null;
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i].replace(/^\n+/, "");
    if (!tok) continue;
    if (tok === MARK) {
      const fields = tokens.slice(i + 1, i + 4 + extraCount);
      i += 3 + extraCount;
      cur = onHead(fields);
      out.push(cur);
      continue;
    }
    i = onToken(tok, tokens, i, cur);
  }
  return out;
}

function parseLog(text, details = false) {
  return parseMarkLog(text, details ? 2 : 0, ([sha, email, time, parents = "", message = ""]) => ({
    ...makeCommit(sha, email, time), paths: [],
    ...(details ? { parents: parents.split(" ").filter(p => SHA.test(p)), message: String(message).slice(0, 65536) } : {}),
  }), (tok, tokens, i, cur) => {
    const m = /^([ACDMRTUXB])\d*$/.exec(tok), two = m && "RC".includes(m[1]);
    const first = tokens[++i], second = two ? tokens[++i] : "";
    if (!m || !cur || !first || second === undefined || (two && !second)) throw unexpected("log");
    const status = statusOf(m[1]);
    if (status) cur.paths.push({ status, path: two ? second : first, oldPath: status === "A" ? "" : first });
    return i;
  });
}

function parseFileLog(text) {
  return parseMarkLog(text, 2, ([sha, email, time, subject = "", body = ""]) => ({
    ...makeCommit(sha, email, time), subject: subject.trim(), assisted: /^Assisted-by:/mi.test(body), path: "", oldPath: "",
  }), (tok, tokens, i, cur) => {
    const m = /^([ACDMRT])\d*$/.exec(tok);
    if (!m || !cur) return i;
    const two = "RC".includes(m[1]), first = tokens[++i] || "", second = two ? tokens[++i] || "" : "";
    if (!cur.path) { cur.path = two ? second : first; cur.oldPath = two ? first : ""; }
    return i;
  });
}

function parseNumstat(text) {
  const tokens = text.split("\0"), counts = new Map();
  let sha = "";
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i].replace(/^\n+/, "");
    if (tok === MARK) { sha = tokens[++i] || ""; continue; }
    const m = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(tok);
    if (!m || !SHA.test(sha)) continue;
    if (!m[3]) i += 2;
    if (!counts.has(sha)) counts.set(sha, { added: m[1] === "-" ? 0 : Number(m[1]), removed: m[2] === "-" ? 0 : Number(m[2]) });
  }
  return counts;
}

function parseRaw(text) {
  const tokens = text.split("\0"), out = [];
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i].replace(/^\n+/, "");
    if (!tok) continue;
    const m = RAW_RE.exec(tok);
    if (!m) throw unexpected("diff");
    const two = "RC".includes(m[5]), first = tokens[++i], second = two ? tokens[++i] : "";
    const entry = parseRawEntry(m, first, second, true);
    if (entry) out.push(entry);
  }
  return out;
}

function parseRawLog(text) {
  return parseMarkLog(text, 0, ([sha, email, time]) => ({ ...makeCommit(sha, email, time), changes: [] }), (tok, tokens, i, cur) => {
    const m = RAW_RE.exec(tok);
    if (!m || !cur) throw unexpected("log");
    const two = "RC".includes(m[5]), first = tokens[++i], second = two ? tokens[++i] : "";
    const entry = parseRawEntry(m, first, second, false);
    if (entry) cur.changes.push(entry);
    return i;
  });
}

function trackMoves(commits, state = null) {
  const moves = [], open = new Map();
  for (const [blob, items] of Array.isArray(state?.open) ? state.open : []) {
    if (typeof blob === "string" && Array.isArray(items)) open.set(blob, items.map(x => ({ ...x })));
  }
  const offset = Number.isSafeInteger(state?.count) && state.count >= 0 ? state.count : 0;
  commits.forEach((c, pos) => {
    const index = offset + pos, added = new Map(), deleted = new Map();
    for (const ch of c.changes) {
      if (ch.status === "R" && ch.oldPath && ch.path && ch.oldPath !== ch.path) moves.push({ sha: c.sha, login: c.login, email: c.email, at: c.at, from: ch.oldPath, to: ch.path });
      else if (ch.status === "A" && ch.newBlob && !EMPTY_BLOBS.has(ch.newBlob)) added.set(ch.newBlob, [...(added.get(ch.newBlob) || []), ch.path]);
      else if (ch.status === "D" && ch.oldBlob && !EMPTY_BLOBS.has(ch.oldBlob)) deleted.set(ch.oldBlob, [...(deleted.get(ch.oldBlob) || []), ch.oldPath]);
    }
    for (const [blob, found] of added) {
      const here = deleted.get(blob) || [];
      const earlier = (open.get(blob) || []).filter(item => item.login && item.login === c.login && c.at - item.at <= PASTE_MS && c.at >= item.at - 60000);
      let from = "";
      if (here.length === 1 && found.length === 1) { from = here[0]; deleted.delete(blob); }
      else if (!here.length && earlier.length === 1 && found.length === 1) { from = earlier[0].path; open.set(blob, open.get(blob).filter(item => item !== earlier[0])); }
      if (from && from !== found[0]) moves.push({ sha: c.sha, login: c.login, email: c.email, at: c.at, from, to: found[0], inferred: true });
    }
    for (const [blob, found] of deleted) if (found.length === 1) open.set(blob, [...(open.get(blob) || []), { path: found[0], login: c.login, at: c.at, index }]);
    if (index % 200 === 0) for (const [blob, items] of open) { const kept = items.filter(x => c.at - x.at <= PASTE_MS); if (kept.length) open.set(blob, kept); else open.delete(blob); }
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
    if (ch !== "\\") {
      const cp = text.codePointAt(i);
      for (const b of Buffer.from(String.fromCodePoint(cp), "utf8")) bytes.push(b);
      if (cp > 0xffff) i++;
      continue;
    }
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
  const first = rest.slice(2, 2 + size);
  return rest.slice(2 + size, 5 + size) === " b/" && first === rest.slice(5 + size) ? first : "";
}

function cloneCached(val) {
  if (val instanceof Map) {
    const out = new Map();
    for (const [k, v] of val) out.set(k, Array.isArray(v) ? v.map(x => (x && typeof x === "object" ? { ...x } : x)) : v);
    return out;
  }
  if (Array.isArray(val)) {
    return val.map(x => (x && typeof x === "object"
      ? { ...x, ...(Array.isArray(x.paths) ? { paths: x.paths.map(p => ({ ...p })) } : {}), ...(Array.isArray(x.changes) ? { changes: x.changes.map(c => ({ ...c })) } : {}) }
      : x));
  }
  if (val && typeof val === "object" && Array.isArray(val.commits)) return { ...val, commits: cloneCached(val.commits) };
  return val;
}

const createGitResultCache = () => ({ ring: new Map(), inflight: new Map(), toplevel: new Map(), bytes: 0 });
function sharedResultCache(rootKey) {
  const reg = (globalThis[GIT_RESULTS_KEY] ||= new Map());
  let cache = reg.get(rootKey);
  if (!cache) { if (reg.size >= 32) reg.clear(); cache = createGitResultCache(); reg.set(rootKey, cache); }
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

function createCatFileParser({ onHeader, onBody, maxHeader = 65536 }) {
  let pending = null, body = null;
  return {
    hasBody: () => Boolean(body),
    push(chunk) {
      const data = pending ? Buffer.concat([pending, chunk]) : chunk;
      pending = null;
      let at = 0;
      while (at < data.length) {
        if (body) {
          const n = Math.min(body.remaining, data.length - at);
          const wanted = body.cap !== null && body.size > body.cap ? Math.max(0, Math.min(n, body.cap - body.kept)) : n;
          if (body.keep && wanted) { body.parts.push(data.subarray(at, at + wanted)); body.kept += wanted; }
          body.remaining -= n; at += n;
          if (!body.remaining) { const done = body; body = null; onBody(done); }
          continue;
        }
        const nl = data.indexOf(10, at);
        if (nl < 0) {
          pending = data.subarray(at);
          if (pending.length > maxHeader) throw unexpected("cat-file");
          return;
        }
        const header = data.toString("utf8", at, nl);
        at = nl + 1;
        body = onHeader(header) || null;
      }
    },
  };
}

let gitLogger = null;
const useGitLogger = logger => { gitLogger = logger || null; };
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

async function readHeadState(root, io, { gitFallback = false } = {}) {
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
      const out = await new Promise((res, rej) => childProcess.execFile(
        resolveGitShim("git"), ["-C", root, "rev-parse", "--verify", "--quiet", "HEAD^{commit}"],
        { encoding: "utf8", env: gitEnv(), timeout: 5000, windowsHide: true }, (e, s) => (e ? rej(e) : res(s)),
      ));
      if (SHA.test(String(out || "").trim())) sha = String(out).trim();
    } catch {}
  }
  return { signature: JSON.stringify(parts), sha, ref, unborn: Boolean(ref && !sha), worktree, commonDir };
}

async function readHeadOid(repoDir) {
  const { sha, ref, unborn, worktree, commonDir } = await readHeadState(repoDir, headIo(fs), { gitFallback: true });
  return { sha, ref, unborn, worktree, commonDir };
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

class GitHistory {
  constructor({ root, gitPath = "", execFile = childProcess.execFile, spawn = childProcess.spawn, timeout = 15000, maxBlob = 1048576, logger = gitLogger, remember = false, shareCache = true, resultCache = null } = {}) {
    Object.assign(this, {
      root, gitPath: gitPath || resolveGitShim("git"), execFile, spawn, logger,
      timeout: Number.isSafeInteger(timeout) && timeout > 0 ? timeout : 15000,
      maxBlob: Number.isSafeInteger(maxBlob) && maxBlob >= 0 ? maxBlob : 1048576,
      children: new Set(), streams: new Set(), disposed: false,
      answers: remember ? new Map() : null,
      shareCache: Boolean(shareCache && execFile === childProcess.execFile && spawn === childProcess.spawn),
      resultCache, _resolvedRoot: null, _batch: null,
    });
  }

  _rootKey() {
    if (!this._resolvedRoot) {
      try { this._resolvedRoot = fs.realpathSync(paths.resolve(this.root)); } catch { this._resolvedRoot = paths.resolve(String(this.root || "")); }
    }
    return this._resolvedRoot;
  }
  _results() { return this.resultCache || (this.shareCache ? sharedResultCache(this._rootKey()) : null); }
  invalidateCache() {
    const c = this._results();
    if (!c) return;
    c.ring.clear();
    c.bytes = 0;
  }

  async _withHeadRing(kind, headArg, paramsKey, produce) {
    const sha = SHA.test(headArg || "") ? headArg : await this.head(), cache = this._results();
    if (!sha || !cache) return (await produce(sha || headArg))[0];
    const key = `${kind}\0${sha}\0${paramsKey}`, hit = cache.ring.get(key);
    if (hit) {
      cache.ring.delete(key);
      cache.ring.set(key, hit);
      return cloneCached(hit.value);
    }
    const flight = cache.inflight.get(key);
    if (flight && !flight.owner.disposed) {
      try { return cloneCached(await flight.promise); }
      catch (err) { if (this.disposed || err?.code !== "ORBIT_GIT_DISPOSED") throw err; }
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
    if (this.disposed) throw disposedErr();
    if (typeof this.root !== "string" || !paths.isAbsolute(this.root)) throw new TypeError("The Git history root must be an absolute vault path.");
    if (typeof this.gitPath !== "string" || !this.gitPath.trim() || /[\0\r\n]/.test(this.gitPath)) throw new TypeError("Invalid Git binary.");
  }
  argv(args) { return ["-C", this.root, "-c", "core.quotepath=off", ...args]; }

  run(args, { maxBuffer = SMALL, codes = [], signal = null } = {}) {
    return new Promise((resolve, reject) => {
      try { this.ready(); } catch (err) { reject(err); return; }
      if (signal?.aborted) {
        reject(abortedErr());
        return;
      }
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
        if (this.disposed) return reject(disposedErr());
        if (isAbort(error) || (error && signal?.aborted)) return reject(abortedErr());
        const output = Buffer.isBuffer(stdout) ? stdout : Buffer.from(String(stdout ?? ""));
        if (!error) return resolve({ code: 0, stdout: output });
        if (Number.isInteger(error.code) && codes.includes(error.code)) return resolve({ code: error.code, stdout: output });
        reject(gitFailure(args[0], error, stderr));
      };
      try {
        child = this.execFile(
          this.gitPath, this.argv(args),
          { encoding: "buffer", env: gitEnv(), maxBuffer, timeout: this.timeout, windowsHide: true, ...(signal ? { signal } : {}) },
          done,
        );
      } catch (err) {
        reject(gitFailure(args[0], err));
        return;
      }
      if (child && !this.disposed) this.children.add(child);
    });
  }

  async _shaCmd(args, codes = []) {
    const { code, stdout } = await this.run(args, { codes });
    const sha = code ? "" : stdout.toString("utf8").trim().split("\n")[0];
    return SHA.test(sha) ? sha : null;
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
    } catch (err) { if (this.disposed) throw err; return false; }
  }

  async head() {
    if (this.run === GitHistory.prototype.run && this.execFile === childProcess.execFile && this.spawn === childProcess.spawn
      && typeof this.root === "string" && paths.isAbsolute(this.root)) {
      try { const s = await readHeadState(this.root, headIo(fs)); if (SHA.test(s.sha)) return s.sha; } catch {}
    }
    return this._shaCmd(["rev-parse", "--verify", "--quiet", "HEAD^{commit}"], [1]);
  }
  async exists(sha) { return (await this.run(["rev-parse", "--verify", "--quiet", `${revision(sha, false)}^{commit}`], { codes: [1] })).code === 0; }
  async isAncestor(a, b) { return this.remembered("isAncestor", a, b, async () => (await this.run(["merge-base", "--is-ancestor", revision(a), revision(b)], { codes: [1] })).code === 0); }
  async mergeBase(a, b) { return this.remembered("mergeBase", a, b, () => this._shaCmd(["merge-base", revision(a), revision(b)], [1])); }
  async upstream() { return this._shaCmd(["rev-parse", "--verify", "--quiet", "@{upstream}^{commit}"], [1, 128]); }
  async ignored(p) { return (await this.run(["check-ignore", "-q", "--", `./${repoPath(p)}`], { codes: [1] })).code === 0; }
  async commitBefore(head, atMs) {
    if (!Number.isSafeInteger(atMs) || atMs < 0) throw new TypeError("Invalid time.");
    return this._shaCmd(["log", "-1", "--first-parent", ...LOG_CLEAN, `--before=${Math.floor(atMs / 1000)}`, "--format=%H", revision(head), "--"]);
  }
  async rootOf(head) {
    const { stdout } = await this.run(["log", "--first-parent", "--max-parents=0", ...LOG_CLEAN, "--format=%H", revision(head), "--"]);
    const sha = stdout.toString("utf8").trim().split("\n").at(-1);
    return SHA.test(sha || "") ? sha : null;
  }

  async log(base, head, { details = false, paths: only = [] } = {}) {
    const fmt = details ? `${FMT_BASE}%x00%P%x00%B` : FMT_BASE;
    const args = ["log", "--no-merges", "--topo-order", "--reverse", "--name-status", "-z", "-M", ...LOG_CLEAN, fmt, `${revision(base)}..${revision(head)}`, "--", ...litSpecs(only)];
    const { stdout } = await this.run(args, { maxBuffer: LARGE });
    return parseLog(stdout.toString("utf8"), details);
  }

  async markdownLog({ base = null, head = "HEAD", since = 0, max = 2000 } = {}) {
    const count = Number.isSafeInteger(max) && max > 0 ? Math.min(max, 20000) : 2000;
    const rev = revision(head), from = base ? revision(base) : "";
    return this._withHeadRing("markdownLog", rev, `${from}\0${since}\0${count}`, async sha => {
      const after = Number.isSafeInteger(since) && since > 0 ? [`--since=${Math.floor(since / 1000)}`] : [];
      const args = ["log", "--no-merges", "--name-status", "-z", "-M", ...LOG_CLEAN, `-n${count + 1}`, `${FMT_BASE}%x00%P%x00`, ...after, from ? `${from}..${sha}` : sha, "--", MARKDOWN];
      const { stdout } = await this.run(args, { maxBuffer: LARGE });
      const commits = parseLog(stdout.toString("utf8"), true);
      return [{ commits: commits.slice(0, count).reverse(), more: commits.length > count }, stdout.length];
    });
  }

  async graph(base, head) {
    const { stdout } = await this.run(["rev-list", "--parents", "--topo-order", `${revision(base, false)}..${revision(head, false)}`, "--"], { maxBuffer: LARGE });
    const g = new Map();
    for (const line of stdout.toString("utf8").split("\n")) {
      const [sha, ...ps] = line.trim().split(" ");
      if (SHA.test(sha || "")) g.set(sha, ps.filter(p => SHA.test(p)));
    }
    return g;
  }

  async folderHistory(folder, head = "HEAD") {
    const spec = repoPath(folder), prefix = `${spec}/`, out = new Map();
    for (const [p, list] of await this.histories(spec, head)) if (p.startsWith(prefix)) out.set(p, list);
    return out;
  }

  async histories(spec, head = "HEAD") {
    return this._withHeadRing("histories", revision(head), spec, async sha => {
      const found = new Map(), add = (p, e) => { let l = found.get(p); if (!l) found.set(p, (l = [])); l.push(e); };
      const tail = ["-z", "--no-renames", ...LOG_CLEAN, FMT_BASE, sha, "--", `:(literal)${spec}`];
      const [plain, merges] = await Promise.all([
        this.run(["log", "--no-merges", "--full-history", "--reverse", "--name-status", ...tail], { maxBuffer: LARGE }),
        this.run(["log", "--merges", "--full-history", "--reverse", "--cc", "--name-only", ...tail], { maxBuffer: LARGE }),
      ]);
      for (const c of parseLog(plain.stdout.toString("utf8"))) for (const e of c.paths) add(e.path, { sha: c.sha, email: c.email, login: c.login, at: c.at, status: e.status || "" });
      const merged = parseMarkLog(merges.stdout.toString("utf8"), 0, ([s, email, time]) => ({ ...makeCommit(s, email, time), paths: new Set() }), (tok, _t, i, cur) => { if (cur) cur.paths.add(tok); return i; });
      for (const c of merged) for (const p of c.paths) add(p, { sha: c.sha, email: c.email, login: c.login, at: c.at, status: "merge" });
      for (const l of found.values()) l.sort((a, b) => a.at - b.at);
      return [found, plain.stdout.length + merges.stdout.length];
    });
  }

  async changes(base, head, { firstParent = false, merges = false } = {}) {
    const from = base ? revision(base) : "", to = revision(head);
    const mode = firstParent && merges ? "fpm" : firstParent ? "fp" : merges ? "m" : "";
    const modeFlags = firstParent && merges ? ["--first-parent", "-m"] : firstParent ? ["--first-parent", "--no-merges"] : merges ? ["-m"] : ["--no-merges"];
    return this._withHeadRing("changes", to, mode ? `${from}\0${mode}` : from, async sha => {
      const args = [
        "log", ...modeFlags, "--topo-order", "--reverse", "--diff-filter=ADR", "-M", `-l${RENAME_LIMIT}`,
        "--raw", "--no-abbrev", "-z", ...LOG_CLEAN, FMT_BASE, from ? `${from}..${sha}` : sha, "--",
      ];
      const { stdout } = await this.run(args, { maxBuffer: 4 * LARGE });
      return [parseRawLog(stdout.toString("utf8")), stdout.length];
    });
  }
  async renames(base, head) { return movesOf(await this.changes(base, head)); }

  async reachable(base, head) {
    const { stdout } = await this.run(["rev-list", "--no-merges", base ? `${revision(base)}..${revision(head)}` : revision(head), "--"], { maxBuffer: LARGE });
    return new Set(stdout.toString("utf8").split("\n").map(l => l.trim()).filter(s => SHA.test(s)));
  }

  async fileLog(p, limit = 60) {
    const file = repoPath(p), count = Number.isSafeInteger(limit) ? Math.min(200, Math.max(1, limit)) : 60;
    const common = ["log", "--follow", `-n${count}`, "-M", "-z", ...LOG_CLEAN];
    const [names, stats] = await Promise.all([
      this.run([...common, "--name-status", `${FMT_BASE}%x00%s%x00%b`, "--", file], { maxBuffer: LARGE }),
      this.run([...common, "--numstat", `--format=%x00${MARK}%x00%H`, "--", file], { maxBuffer: LARGE }),
    ]);
    const commits = parseFileLog(names.stdout.toString("utf8")), counts = parseNumstat(stats.stdout.toString("utf8"));
    for (const c of commits) Object.assign(c, counts.get(c.sha) || { added: 0, removed: 0 });
    return commits;
  }

  async noteLog(p, limit = 200, { moves = null, rev = "HEAD" } = {}) {
    const file = repoPath(p), count = Number.isSafeInteger(limit) ? Math.min(500, Math.max(1, limit)) : 200;
    const chain = Array.isArray(moves) ? moves.flatMap(m => { try { return m && SHA.test(m.sha || "") ? [{ from: repoPath(m.from), to: repoPath(m.to), sha: m.sha }] : []; } catch { return []; } }) : null;
    const chainKey = chain ? chain.map(m => `${m.sha}:${m.from}>${m.to}`).join("\0") : "follow";
    const fmt = `${FMT_BASE}%x00%P%x00%B`;
    return this._withHeadRing("noteLog", revision(rev), `${file}\0${count}\0${chainKey}`, async sha => {
      if (!chain) {
        const { stdout } = await this.run(["log", "--follow", "--no-merges", `-n${count}`, "-M", "--name-status", "-z", ...LOG_CLEAN, fmt, sha, "--", file], { maxBuffer: LARGE });
        return [parseLog(stdout.toString("utf8"), true).reverse(), stdout.length];
      }
      const newest = [];
      let cur = file, rev = sha, rem = count, bytes = 0;
      for (let step = 0; step < 8 && rem > 0; step++) {
        const { stdout } = await this.run(["log", "--no-merges", `-n${rem}`, "-M", "--name-status", "-z", ...LOG_CLEAN, fmt, rev, "--", `:(literal)${cur}`], { maxBuffer: LARGE });
        bytes += stdout.length;
        const commits = parseLog(stdout.toString("utf8"), true);
        newest.push(...commits); rem -= commits.length;
        const oldest = commits.at(-1), entry = oldest?.paths.find(i => i.path === cur);
        if (rem <= 0 || entry?.status !== "A" || !oldest.parents.length) break;
        const move = chain.find(i => i.to === cur && i.sha === oldest.sha);
        if (!move) break;
        entry.status = "R"; entry.oldPath = move.from; rev = oldest.parents[0]; cur = move.from;
      }
      return [newest.reverse(), bytes];
    });
  }

  async diff(base, head, only = []) {
    const { stdout } = await this.run(["diff", "--raw", "--no-abbrev", "-z", "-M", "--no-ext-diff", "--no-textconv", "--no-color", revision(base), revision(head), "--", ...litSpecs(only)], { maxBuffer: LARGE });
    return parseRaw(stdout.toString("utf8"));
  }
  async diffTree(fromSha, toSha, { only = [] } = {}) {
    const { stdout } = await this.run(["diff-tree", "-r", "--raw", "--no-abbrev", "-z", "-M", "--no-color", revision(fromSha), revision(toSha), "--", ...litSpecs(only)], { maxBuffer: LARGE });
    return parseRaw(stdout.toString("utf8"));
  }

  async ancestry(base, head) {
    const from = revision(base, false), to = revision(head, false);
    const { stdout } = await this.run(["log", "--ancestry-path", "--topo-order", "-z", ...LOG_CLEAN, "--format=%H %P", `${from}..${to}`, "--"], { maxBuffer: LARGE });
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
    const worker = { child, queue: [], dead: false, idle: null };
    const kill = err => {
      if (worker.dead) return;
      worker.dead = true; clearTimeout(worker.idle); this.children.delete(child);
      if (this._batch === worker) this._batch = null;
      try { child.kill(); } catch {}
      const pending = worker.queue.splice(0);
      if (worker.curReq) { pending.unshift(worker.curReq); worker.curReq = null; }
      for (const req of pending) req.reject(err || disposedErr());
    };
    const armIdle = () => {
      clearTimeout(worker.idle);
      if (!worker.queue.length && !worker.curReq) { worker.idle = setTimeout(() => kill(null), BATCH_IDLE_MS); worker.idle?.unref?.(); }
    };
    const parser = createCatFileParser({
      onHeader: header => {
        const req = worker.queue.shift();
        if (!req) return null;
        if (/ (?:missing|ambiguous)$/.test(header)) { req.resolve(null); armIdle(); return null; }
        const m = HDR_RE.exec(header);
        if (!m) { kill(unexpected("cat-file")); return null; }
        const size = Number(m[3]);
        worker.curReq = req;
        return { req, type: m[2], size, remaining: size + 1, keep: m[2] === "blob" && size <= this.maxBlob, parts: [], cap: null, kept: 0 };
      },
      onBody: b => {
        worker.curReq = null;
        b.req.resolve(b.type === "blob" && b.keep ? Buffer.concat(b.parts).subarray(0, b.size) : null);
        armIdle();
      },
    });
    child.stdout.on("data", chunk => { try { parser.push(chunk); } catch (err) { kill(err); } });
    child.stdin.on("error", () => {});
    child.on("error", err => kill(gitFailure("cat-file", err)));
    child.on("close", () => kill(gitFailure("cat-file", { code: 1 })));
    worker.close = () => kill(disposedErr());
    return (this._batch = worker);
  }

  readBlob(spec) {
    const valid = blobSpec(spec), worker = this._ensureBatchWorker();
    clearTimeout(worker.idle);
    return new Promise((resolve, reject) => { worker.queue.push({ resolve, reject }); worker.child.stdin.write(`${valid}\n`); });
  }
  async readBlobs(specs) {
    const list = [...new Set(Array.from(specs || [], blobSpec))], out = new Map();
    if (!list.length) return out;
    const bufs = await Promise.all(list.map(s => this.readBlob(s)));
    list.forEach((s, i) => out.set(s, bufs[i]));
    return out;
  }

  blobs(specs, { check = false, signal = null, maxBytes = null } = {}) {
    return new Promise((resolve, reject) => {
      let list;
      try { this.ready(); list = [...new Set(Array.from(specs || [], blobSpec))]; } catch (err) { reject(err); return; }
      if (signal?.aborted) { reject(abortedErr()); return; }
      const results = new Map();
      if (!list.length) { resolve(results); return; }
      let child;
      try { child = this.spawn(this.gitPath, this.argv(["cat-file", check ? "--batch-check" : "--batch", "--buffer"]), { env: gitEnv(), windowsHide: true, stdio: ["pipe", "pipe", "pipe"] }); }
      catch (err) { reject(gitFailure("cat-file", err)); return; }
      this.children.add(child);
      let index = 0, stderr = "", settled = false, timer = null, release = () => {};
      const finish = error => {
        if (settled) return;
        settled = true; clearTimeout(timer); this.children.delete(child); this.streams.delete(finish); release();
        if (error) { try { child.kill(); } catch {} reject(error); } else resolve(results);
      };
      this.streams.add(finish);
      release = onAbort(signal, () => finish(abortedErr()));
      const arm = () => { clearTimeout(timer); timer = setTimeout(() => finish(gitFailure("cat-file", { timedOut: true, killed: true }, stderr)), this.timeout); };
      const head = Number.isSafeInteger(maxBytes) && maxBytes >= 0 ? maxBytes : null;
      const parser = createCatFileParser({
        onHeader: header => {
          if (index >= list.length) throw unexpected("cat-file");
          const spec = list[index];
          if (/ (?:missing|ambiguous)$/.test(header)) { results.set(spec, { missing: true }); index++; return null; }
          const m = HDR_RE.exec(header);
          if (!m) throw unexpected("cat-file");
          const type = m[2], size = Number(m[3]);
          if (check) { results.set(spec, type === "blob" ? { present: true, size, id: m[1] } : { missing: true }); index++; return null; }
          return { spec, type, size, remaining: size + 1, keep: type === "blob" && (size <= this.maxBlob || (head !== null && size > head)), parts: [], cap: head, kept: 0 };
        },
        onBody: ({ spec, type, size, keep, parts }) => {
          index++;
          if (type !== "blob") results.set(spec, { missing: true });
          else if (head !== null && size > head) results.set(spec, { text: new StringDecoder("utf8").write(Buffer.concat(parts).subarray(0, head)), truncated: true, size });
          else results.set(spec, keep ? { text: Buffer.concat(parts).subarray(0, size).toString("utf8") } : { tooLarge: true, size });
        },
      });
      child.stdout.on("data", chunk => { if (settled) return; arm(); try { parser.push(chunk); } catch (err) { finish(err); } });
      child.stderr?.on("data", chunk => { if (stderr.length < 4096) stderr += chunk.toString("utf8"); });
      child.on("error", err => finish(gitFailure("cat-file", err, stderr)));
      child.on("close", (code, sig) => {
        if (this.disposed) finish(disposedErr());
        else if (index < list.length || parser.hasBody()) finish(gitFailure("cat-file", { code: Number.isInteger(code) && code ? code : null, signal: sig || null }, stderr));
        else finish();
      });
      child.stdin.on("error", () => {});
      arm();
      child.stdin.end(`${list.join("\n")}\n`);
    });
  }

  async dayIndex({ since = 0, until = 0, head = "HEAD", exclude = STORE_EXCLUDES } = {}) {
    const rev = revision(head), skip = exclSpecs(exclude);
    return this._withHeadRing("dayIndex", rev, `${since}\0${until}\0${skip.join(",")}`, async sha => {
      const { stdout } = await this.run(["log", "--no-merges", "--full-history", ...LOG_CLEAN, "--format=%H %at", ...windowArgs(since, until), sha, "--", MARKDOWN, ...skip], { maxBuffer: LARGE });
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
      catch (err) { reject(gitFailure("log", err)); return; }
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
        if (error) { try { child.kill(); } catch {} reject(this.disposed ? disposedErr() : error); }
        else resolve(result);
      };
      this.streams.add(finish);
      release = onAbort(signal, () => finish(abortedErr()));
      const arm = () => { clearTimeout(timer); if (!settled && !paused) timer = setTimeout(() => finish(gitFailure("log", { timedOut: true, killed: true }, stderr)), this.timeout); };
      const pace = async () => { if (Date.now() - slice >= PATCH_SLICE) { await yieldTurn(); slice = Date.now(); } if (!paused && !exit) arm(); };
      const pump = async () => {
        if (working || settled) return;
        working = true;
        try {
          while (!settled && (queue.length || onDrainReady?.has())) {
            if (onDrainReady?.has()) { clearTimeout(timer); await onDrainReady.next(); slice = Date.now(); await pace(); continue; }
            const chunk = queue.shift(); queued -= chunk.length;
            onText(decoder.write(chunk));
            await pace();
            if (paused && queued < PATCH_QUEUE / 4 && !settled) { paused = false; child.stdout.resume(); arm(); }
          }
          if (!settled && exit) {
            if (this.disposed) return finish(disposedErr());
            if (exit.code !== 0) return finish(gitFailure("log", { code: exit.code, signal: exit.signal, killed: false }, stderr));
            onText(decoder.end());
            const result = onEnd();
            if (onDrainReady) while (!settled && onDrainReady.has()) { clearTimeout(timer); await onDrainReady.next(); slice = Date.now(); await pace(); }
            finish(null, result);
          }
        } catch (err) { finish(err); } finally { working = false; }
        if (!settled && (queue.length || onDrainReady?.has() || exit)) void pump();
      };
      child.stdout.on("data", chunk => {
        if (settled) return;
        queue.push(chunk); queued += chunk.length;
        if (queued > PATCH_QUEUE && !paused) { paused = true; child.stdout.pause(); clearTimeout(timer); } else arm();
        void pump();
      });
      child.stderr?.on("data", chunk => { if (stderr.length < 4096) stderr += chunk.toString("utf8"); });
      child.on("error", err => finish(gitFailure("log", err, stderr)));
      child.on("close", (code, sig) => { exit = { code: Number.isInteger(code) ? code : sig ? null : 0, signal: sig || null }; clearTimeout(timer); void pump(); });
      arm();
    });
  }

  patchLog({ since = 0, until = 0, head = "HEAD", commits = null, exclude = STORE_EXCLUDES, signal = null } = {}, onCommit) {
    let args, listed = null;
    try {
      this.ready();
      if (signal?.aborted) return Promise.reject(abortedErr());
      if (typeof onCommit !== "function") throw new TypeError("patchLog needs a callback.");
      if (commits !== null) listed = [...new Set(Array.from(commits || [], s => revision(s, false)))];
      const skip = exclSpecs(exclude);
      const flags = ["-p", "-U0", "-M", `-l${RENAME_LIMIT}`, "--full-index", "--no-merges", ...LOG_CLEAN, "--no-ext-diff", "--no-textconv", "--src-prefix=a/", "--dst-prefix=b/", `${FMT_BASE}%x00%B%x00`];
      args = this.argv(listed ? ["log", "--no-walk", "--stdin", ...flags, "--", MARKDOWN, ...skip] : ["log", ...flags, "--full-history", ...windowArgs(since, until), revision(head), "--", MARKDOWN, ...skip]);
    } catch (err) { return Promise.reject(err); }
    if (listed && !listed.length) return Promise.resolve({ commits: 0 });
    const ready = [];
    let count = 0, partial = "", cutting = false, header = null, commit = null, file = null, hunk = null;
    const closeFile = () => {
      if (file && commit) {
        const { kept: _k, ...entry } = file;
        entry.path ||= entry.oldPath || "";
        entry.oldPath = entry.status === "A" ? "" : entry.status === "R" ? entry.oldPath : entry.path;
        if (entry.path) commit.files.push(entry);
      }
      file = hunk = null;
    };
    const closeCommit = () => { closeFile(); if (commit) { ready.push(commit); count++; } commit = null; };
    const keepLine = (list, text, cut) => {
      if (cut) file.cut = (file.cut || 0) + 1;
      if (file.kept >= PATCH_LINES) { file.dropped = (file.dropped || 0) + 1; return; }
      file.kept++; list.push(text);
    };
    const startHeader = f => { commit = { ...makeCommit(f[2], f[3], f[4]), message: (f[5] || "").slice(0, 65536), files: [] }; };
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
      if (hunk && (hunk.rem > 0 || hunk.add > 0)) {
        const s = text[0];
        if (s === "-" && hunk.rem > 0) { hunk.rem--; keepLine(hunk.entry.removed, text.slice(1), cut); return; }
        if (s === "+" && hunk.add > 0) { hunk.add--; keepLine(hunk.entry.added, text.slice(1), cut); return; }
        if (s === "\\" || s === " ") return;
        hunk = null;
      }
      if (text.startsWith("\\")) return;
      if (text.startsWith("diff --git ")) { closeFile(); file = { path: diffGitPath(text.slice(11)), oldPath: "", status: "M", hunks: [], kept: 0 }; return; }
      if (!file) return;
      const m = HUNK.exec(text);
      if (m) {
        const entry = { start: Number(m[3]), oldStart: Number(m[1]), removed: [], added: [] };
        file.hunks.push(entry);
        hunk = { entry, rem: m[2] === undefined ? 1 : Number(m[2]), add: m[4] === undefined ? 1 : Number(m[4]) };
        return;
      }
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
        for (let at = 0; at < text.length;) {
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
      if (signal?.aborted) return Promise.reject(abortedErr());
      args = this.argv([
        "log", "--no-merges", "--full-history", "--date-order", "--reverse", "--diff-filter=ADR", "-M",
        `-l${RENAME_LIMIT}`, "--raw", "--no-abbrev", "-z", ...LOG_CLEAN, FMT_BASE,
        ...windowArgs(since, until), revision(head), "--", ...exclSpecs(exclude),
      ]);
    } catch (err) { return Promise.reject(err); }
    const commits = [];
    let pending = "", cur = null, expected = null;
    const pushToken = raw => {
      if (expected) {
        expected.buf.push(raw);
        if (expected.buf.length < expected.need) return;
        const { kind, buf } = expected; expected = null;
        if (kind === "commit") { cur = { ...makeCommit(buf[0], buf[1], buf[2]), changes: [] }; commits.push(cur); }
        else { const e = parseRawEntry(kind, buf[0], "RC".includes(kind[5]) ? buf[1] : "", false); if (e) cur.changes.push(e); }
        return;
      }
      const tok = raw.replace(/^\n+/, "");
      if (!tok) return;
      if (tok === MARK) { expected = { kind: "commit", need: 3, buf: [] }; return; }
      const m = RAW_RE.exec(tok);
      if (!m || !cur) throw unexpected("log");
      expected = { kind: m, need: "RC".includes(m[5]) ? 2 : 1, buf: [] };
    };
    return this._streamGit(args, {
      signal, perfName: "file-events",
      onText(text) {
        for (let from = 0; from < text.length;) {
          const nul = text.indexOf("\0", from);
          if (nul < 0) { pending += text.slice(from); if (pending.length > PATCH_HEADER) throw unexpected("log"); break; }
          const tok = pending + text.slice(from, nul); pending = ""; pushToken(tok); from = nul + 1;
        }
      },
      onEnd() { if (pending) { pushToken(pending); pending = ""; } if (expected) throw unexpected("log"); return commits; },
    });
  }

  async addedFiles({ since = 0, until = 0, head = "HEAD", exclude = STORE_EXCLUDES } = {}) {
    const args = [
      "log", "--no-merges", "--full-history", "--diff-filter=A", "-M", `-l${RENAME_LIMIT}`, "--name-only", "-z",
      ...LOG_CLEAN, `${FMT_BASE}%x00`, ...windowArgs(since, until), revision(head), "--", ":(exclude,glob,icase)**/*.md", ...exclSpecs(exclude),
    ];
    const { stdout } = await this.run(args, { maxBuffer: 4 * LARGE });
    const parsed = parseMarkLog(
      stdout.toString("utf8"), 0,
      ([sha, email, time]) => ({ ...makeCommit(sha, email, time), paths: [] }),
      (tok, _t, i, cur) => { if (cur && !/\.md$/i.test(tok)) cur.paths.push(tok); return i; },
    );
    return parsed.filter(c => c.paths.length);
  }

  async blame(rev, p, lines) {
    const target = revision(rev), file = repoPath(p), result = new Map();
    const wanted = [...new Set(Array.from(lines || [], Number).filter(l => Number.isSafeInteger(l) && l > 0))].sort((a, b) => a - b);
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
      if (h) {
        cur = h[1];
        owners.set(Number(h[2]), cur);
      } else if (cur && line.startsWith("author-mail ")) {
        emails.set(cur, line.slice(12).trim().replace(/^<|>$/g, ""));
      }
    }
    for (const l of wanted) {
      const sha = owners.get(l);
      if (sha) {
        const email = emails.get(sha) || "";
        result.set(l, { sha, email, login: loginFromEmail(email) });
      }
    }
    return result;
  }

  dispose() {
    this.disposed = true;
    this._batch?.close?.();
    this._batch = null;
    for (const finish of [...this.streams]) finish(disposedErr());
    for (const child of this.children) try { child.kill(); } catch {}
    this.children.clear();
  }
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

function watchHead({ root, fs: files = fs, interval = HEAD_POLL_ACTIVE_MS, onChange, app = null, bus = null, timers = null }) {
  const period = Number.isFinite(interval) && interval >= HEAD_POLL_MIN_MS ? interval : HEAD_POLL_ACTIVE_MS;
  const shared = files === fs && !timers ? (globalThis[HEAD_WATCHERS_KEY] ||= new Map()) : null;
  let watcher = shared?.get(root);
  if (!watcher) {
    const created = headPoller({ root, files, clock: timers || sysClock, onStop: () => { if (shared?.get(root) === created) shared.delete(root); } });
    watcher = created;
    shared?.set(root, watcher);
  }
  watcher.attach({ app, bus });
  return watcher.subscribe(onChange, period);
}

function headPoller({ root, files, clock, onStop }) {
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
    const found = [...channels, ...[...apps].map(a => a?.[CHANGE_BUS_KEY])]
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
      const s = await readHeadState(root, io, { gitFallback: files === fs });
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
      for (const wp of new Set([dirs.dir, paths.join(dirs.commonDir, "refs", "heads")])) {
        try {
          const w = fs.watch(wp, { persistent: false }, trigger);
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

function getGitClient(appOrCwd, options = {}) {
  const isApp = appOrCwd && typeof appOrCwd === "object" && appOrCwd.vault;
  const repoDir = isApp ? appOrCwd.vault.adapter?.getBasePath?.() || "" : String(appOrCwd || "");
  if (!repoDir) throw new Error("getGitClient requires a vault app or repository directory.");
  const shared = isApp ? require("../runtime/shared").getShared(appOrCwd) : null;
  const pool = shared ? shared.gitClients : (globalThis[Symbol.for("orbit.gitClients.v1")] ||= new Map());
  const key = paths.resolve(repoDir);
  let client = pool.get(key);
  if (client && !client._history.disposed) return client;
  const h = new GitHistory({ root: key, ...options });
  client = {
    _history: h, readHead: () => readHeadOid(key), readBlob: s => h.readBlob(s), readBlobs: s => h.readBlobs(s),
    diffTree: (f, t, o) => h.diffTree(f, t, o), logFile: (p, o) => h.fileLog(p, o?.limit), config: ks => readGitConfig(key, ks),
    watchHead: (l, o = {}) => watchHead({ root: key, onChange: l, app: isApp ? appOrCwd : null, ...o }),
    dispose() { if (pool.get(key) === client) pool.delete(key); h.dispose(); },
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
