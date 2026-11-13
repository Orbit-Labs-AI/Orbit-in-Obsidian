"use strict";

// Read-only Git access for the activity feed: rev-parse, cat-file, merge-base, log, diff and blame only.
// Revisions are validated hex SHAs (or HEAD); paths follow "--" or "<sha>:". Nothing here writes to the repository.
const childProcess = require("node:child_process");
const fs = require("node:fs");
const paths = require("node:path");
const { StringDecoder } = require("node:string_decoder");
const { loginFromEmail } = require("./core");

const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const MARK = "ORBIT-COMMIT";
const SMALL = 1048576, LARGE = 64 * 1048576, MAX_RANGES = 200;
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
function blobSpec(value) {
  const at = typeof value === "string" ? value.indexOf(":") : -1;
  if (at < 0) return revision(value, false);
  revision(value.slice(0, at)); repoPath(value.slice(at + 1)); return value;
}
const statusOf = letter => letter === "C" ? "A" : "ADMRT".includes(letter) ? letter : "";
const zero = sha => /^0+$/.test(sha) ? "" : sha;
function gitFailure(command, error, stderr = "") {
  const detail = String(stderr || "").trim().split(/\r?\n/)[0].slice(0, 200);
  const reason = error?.code === "ENOENT" ? "could not start Git" : error?.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER" ? "exceeded its output limit"
    : error?.killed || error?.signal ? "timed out" : `failed${Number.isInteger(error?.code) ? ` with exit code ${error.code}` : ""}`;
  return Object.assign(new Error(`git ${command} ${reason}${detail ? `: ${detail}` : "."}`), { code: error?.code ?? null });
}
const disposedError = () => Object.assign(new Error("The Git history reader was disposed."), { code: "ORBIT_GIT_DISPOSED" });
const unexpected = command => new Error(`Unexpected git ${command} output.`);
// -z output is positional: a header or status token is never confused with a path, whatever bytes the path holds.
// With details, the header also holds the parents and the whole message (Git refuses NUL bytes in messages).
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
// fileLog output: a header of five positional tokens (an empty body stays a token), then status entries of that commit.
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
// Numstat with -z: "added\tremoved\tpath", or "added\tremoved\t" followed by the old and new paths of a rename.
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
    // A copy is an add: its source is never read as the old version.
    const copy = match[5] === "C";
    changes.push({ status, path: two ? second : first, oldPath: status === "A" ? "" : first, oldMode: copy ? "000000" : match[1], newMode: match[2],
      oldBlob: copy ? "" : zero(match[3]), newBlob: zero(match[4]) });
  }
  return changes;
}

// Rename detection for move following and document lifecycles. Git skips inexact rename detection in a commit whose
// added × deleted paths exceed renameLimit² (diff.renameLimit, 1000 by default for log), so a bulk move with edits would
// read as deletions and additions; 4000 covers a store move or a vault-wide rename batch. Exact renames are found anyway.
const RENAME_LIMIT = 4000;
// The empty blob (SHA-1 and SHA-256): two empty notes are no evidence that one became the other.
const EMPTY_BLOBS = new Set(["e69de29bb2d1d6434b8b29ae775ad8c2e48c5391", "473a0f4c3be8a93681a267e3b1e9a7dcda1185436fe141f7749120a303721813"]);
// A deleted file whose identical bytes reappear at a new path counts as moved when the add is in the same commit or, by
// the same author, at most this long after it in Git's order (a cut and paste that Orbit Sync committed in two halves).
const PASTE_MS = 3600000;
// log --raw -z output: a header (MARK, sha, email, author time), then ":<old mode> <new mode> <old> <new> <status>"
// entries followed by one path (two for a rename or copy). Only A, D and R are kept; a copy is an add.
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
// The moves in raw commits (oldest first), in order: Git's renames, plus a deletion whose identical bytes were added
// elsewhere in the same commit or, by the same author, within PASTE_MS later (only when the match is unique, never for
// empty files). Inferred moves carry `inferred: true` and the sha of the commit that added the new path.
function movesOf(commits) {
  const moves = [], open = new Map(); // blob -> [{ path, login, at, index }] deletions not yet explained
  commits.forEach((commit, index) => {
    const added = new Map(), deleted = new Map();
    for (const change of commit.changes) {
      if (change.status === "R" && change.oldPath && change.path && change.oldPath !== change.path) {
        moves.push({ sha: commit.sha, login: commit.login, email: commit.email, at: commit.at, from: change.oldPath, to: change.path });
      } else if (change.status === "A" && change.newBlob && !EMPTY_BLOBS.has(change.newBlob)) added.set(change.newBlob, [...(added.get(change.newBlob) || []), change.path]);
      else if (change.status === "D" && change.oldBlob && !EMPTY_BLOBS.has(change.oldBlob)) deleted.set(change.oldBlob, [...(deleted.get(change.oldBlob) || []), change.oldPath]);
    }
    for (const [blob, paths] of added) {
      const here = deleted.get(blob) || [], earlier = (open.get(blob) || []).filter(item => item.login && item.login === commit.login && commit.at - item.at <= PASTE_MS && commit.at >= item.at - 60000);
      let from = "";
      if (here.length === 1 && paths.length === 1) { from = here[0]; deleted.delete(blob); }
      else if (!here.length && earlier.length === 1 && paths.length === 1) { from = earlier[0].path; open.set(blob, open.get(blob).filter(item => item !== earlier[0])); }
      if (from && from !== paths[0]) moves.push({ sha: commit.sha, login: commit.login, email: commit.email, at: commit.at, from, to: paths[0], inferred: true });
    }
    for (const [blob, paths] of deleted) if (paths.length === 1) open.set(blob, [...(open.get(blob) || []), { path: paths[0], login: commit.login, at: commit.at, index }]);
    // Old candidates expire: a paste comes soon after its cut.
    if (index % 200 === 0) for (const [blob, items] of open) { const kept = items.filter(item => commit.at - item.at <= PASTE_MS); if (kept.length) open.set(blob, kept); else open.delete(blob); }
  });
  return moves;
}

// ---- Statistics reads (0.1.0-dev.7, Notify's statistics) ------------------------------------------------------------
// Markdown paths of the statistics reads; `--full-history` keeps the commits that history simplification would drop with
// a side branch, so the day index and the patch log list exactly the same commits.
const MARKDOWN = ":(glob,icase)**/*.md";
// patchLog bounds its memory: per file at most PATCH_LINES changed lines are kept (the rest are counted as `dropped`),
// a line keeps at most PATCH_LINE characters (longer ones are cut and counted as `cut`), and Git's output waits while
// more than PATCH_QUEUE bytes are not parsed yet. The parser yields to the event loop after about PATCH_SLICE ms of work,
// so Obsidian's interface thread is never held longer than that.
const PATCH_LINES = 20000, PATCH_LINE = 20000, PATCH_QUEUE = 4 * 1048576, PATCH_HEADER = 1048576, PATCH_SLICE = 20;
const later = () => new Promise(resolve => setTimeout(resolve, 0));
// --since/--until for a window in ms (0 leaves that end open). Git compares the committer date; callers widen the window
// and sort commits into days by author time.
function windowArgs(since, until) {
  const args = [];
  if (Number.isSafeInteger(since) && since > 0) args.push(`--since=${Math.floor(since / 1000)}`);
  if (Number.isSafeInteger(until) && until > 0) args.push(`--until=${Math.ceil(until / 1000)}`);
  return args;
}
// A name in a patch header, without Git's C-style quotes: escapes (\t, \", \\, octal bytes …) give their bytes, and
// the bytes are read as UTF-8.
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
// The path of a `--- a/…` or `+++ b/…` header (null for /dev/null); Git adds a tab after a name that holds a space.
function headerPath(rest, prefix) {
  const value = unquote(rest.replace(/\t$/, ""));
  if (value === "/dev/null") return null;
  return value.startsWith(prefix) ? value.slice(prefix.length) : value;
}
// The path of a `diff --git a/X b/X` line, for a change without ---/+++ lines (a mode change, a binary file): quoted
// names, or the two equal halves of an unquoted line. "" when the line is ambiguous (a rename names its paths apart).
function diffGitPath(rest) {
  if (rest.startsWith("\"")) { const match = /^("(?:[^"\\]|\\.)*")\s+("(?:[^"\\]|\\.)*"|\S.*)$/.exec(rest); return match ? headerPath(match[2], "b/") || "" : ""; }
  const size = (rest.length - 5) / 2;
  if (!Number.isInteger(size) || size < 1 || !rest.startsWith("a/")) return "";
  const first = rest.slice(2, 2 + size), second = rest.slice(5 + size);
  return rest.slice(2 + size, 5 + size) === " b/" && first === second ? first : "";
}
const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

// The logger of the plugin whose bundle holds this copy of the module (every plugin bundles its own copy).
let gitLogger = null;
function useGitLogger(logger) { gitLogger = logger || null; }
class GitHistory {
  // `logger` (diagnostics.js; by default the one this bundle set with useGitLogger) times each Git command (perf
  // "git.<command>") and records failures. `remember` (0.1.0): keep the answers of isAncestor and mergeBase for two full
  // SHAs, which never change, for the reader's life (at most 512), so a long-lived reader plans a batch without asking again.
  constructor({ root, gitPath = "git", execFile = childProcess.execFile, spawn = childProcess.spawn, timeout = 15000, maxBlob = 1048576, logger = gitLogger, remember = false } = {}) {
    this.root = root; this.gitPath = gitPath; this.execFile = execFile; this.spawn = spawn; this.logger = logger;
    this.timeout = Number.isSafeInteger(timeout) && timeout > 0 ? timeout : 15000;
    this.maxBlob = Number.isSafeInteger(maxBlob) && maxBlob >= 0 ? maxBlob : 1048576;
    this.children = new Set(); this.disposed = false; this.answers = remember ? new Map() : null;
  }
  // A kept answer for two full SHAs, else Git's (a missing commit, HEAD or a short name always asks Git).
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
          if (error && !(Number.isInteger(error.code) && codes.includes(error.code)) && !this.disposed) this.logger.warn?.("git.failed", { command: args[0], code: error.code ?? null, signal: error.signal ?? null });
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
      // Never borrow a parent repository for a nested, unrelated vault.
      if (!top || fs.realpathSync(paths.resolve(top)) !== fs.realpathSync(paths.resolve(this.root))) return false;
      return Boolean(await this.head());
    } catch (error) { if (this.disposed) throw error; return false; }
  }
  async head() {
    const { code, stdout } = await this.run(["rev-parse", "--verify", "--quiet", "HEAD^{commit}"], { codes: [1] });
    const sha = code ? "" : stdout.toString("utf8").trim();
    return SHA.test(sha) ? sha : null;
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
  // details: true adds `parents` (SHAs) and `message` (the full commit message, for editing-session trailers). paths
  // (optional, 0.1.0) limits the log to commits that touch those repository paths (both names of a rename keep it paired).
  async log(base, head, { details = false, paths: only = [] } = {}) {
    const format = details ? `--format=%x00${MARK}%x00%H%x00%aE%x00%at%x00%P%x00%B` : `--format=%x00${MARK}%x00%H%x00%aE%x00%at`;
    const limit = [...new Set(Array.from(only || [], repoPath))].map(path => `:(literal)${path}`);
    const { stdout } = await this.run(["log", "--no-merges", "--topo-order", "--reverse", "--name-status", "-z", "-M", "--no-color", "--no-show-signature",
      format, `${revision(base)}..${revision(head)}`, "--", ...limit], { maxBuffer: LARGE });
    return parseLog(stdout.toString("utf8"), details);
  }
  // Non-merge commits that touch Markdown files, oldest first, in git.log's details shape without messages ({ sha, email,
  // login, at, parents, message: "", paths }): those of base..head (base null for all of head's history), committed at or
  // after `since` (ms, 0 for no limit), at most `max` of the newest. `more` says that older ones were left out (0.1.0:
  // Notify's team activity, one read when its view opens).
  async markdownLog({ base = null, head = "HEAD", since = 0, max = 2000 } = {}) {
    const count = Number.isSafeInteger(max) && max > 0 ? Math.min(max, 20000) : 2000, range = base ? `${revision(base)}..${revision(head)}` : revision(head);
    const after = Number.isSafeInteger(since) && since > 0 ? [`--since=${Math.floor(since / 1000)}`] : [];
    const { stdout } = await this.run(["log", "--no-merges", "--name-status", "-z", "-M", "--no-color", "--no-show-signature", `-n${count + 1}`,
      `--format=%x00${MARK}%x00%H%x00%aE%x00%at%x00%P%x00`, ...after, range, "--", ":(glob,icase)**/*.md"], { maxBuffer: LARGE });
    const commits = parseLog(stdout.toString("utf8"), true), more = commits.length > count;
    return { commits: commits.slice(0, count).reverse(), more };
  }
  // Every commit of base..head, merges included, with its parents, children before parents (Git's topological order):
  // Map(sha → [parent SHAs]). One process; callers compute reachability from it instead of asking Git per pair (0.1.0).
  async graph(base, head) {
    const { stdout } = await this.run(["rev-list", "--parents", "--topo-order", `${revision(base, false)}..${revision(head, false)}`, "--"], { maxBuffer: LARGE });
    const graph = new Map();
    for (const line of stdout.toString("utf8").split("\n")) {
      const [sha, ...parents] = line.trim().split(" ");
      if (SHA.test(sha || "")) graph.set(sha, parents.filter(parent => SHA.test(parent)));
    }
    return graph;
  }
  // Every commit reachable from HEAD that changed one path, oldest first, without following renames or simplifying
  // history: { sha, email, login, at, status } (A, M, D, R or T; "merge" for a merge whose result for that path differs
  // from every parent, i.e. a merge that wrote its own content there). Used to check who wrote a release record.
  async pathHistory(path) { return (await this.histories(repoPath(path))).get(path) || []; }
  // pathHistory for every file below `folder` in one pair of walks (0.1.0: the release records are checked together):
  // Map(path → the same list).
  async folderHistory(folder) {
    const spec = repoPath(folder), prefix = `${spec}/`, found = new Map();
    for (const [path, list] of await this.histories(spec)) if (path.startsWith(prefix)) found.set(path, list);
    return found;
  }
  async histories(spec) {
    const format = `--format=%x00${MARK}%x00%H%x00%aE%x00%at`, found = new Map();
    const add = (path, entry) => { if (!found.has(path)) found.set(path, []); found.get(path).push(entry); };
    const [plain, merges] = await Promise.all([
      this.run(["log", "--no-merges", "--full-history", "--reverse", "--name-status", "-z", "--no-renames", "--no-color", "--no-show-signature", format, "HEAD", "--", `:(literal)${spec}`], { maxBuffer: LARGE }),
      // --cc (dense combined) names a path only for merges that differ from all parents there.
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
  }
  // Every addition, deletion and rename of non-merge commits, oldest first in Git's topological order, with blob IDs:
  // [{ sha, email, login, at, changes: [{ status: "A"|"D"|"R", path, oldPath, oldBlob, newBlob }] }]. Rename detection
  // uses RENAME_LIMIT, so bulk renames pair up. base may be null for the whole history reachable from head.
  async changes(base, head) {
    const range = base ? `${revision(base)}..${revision(head)}` : revision(head);
    const { stdout } = await this.run(["log", "--no-merges", "--topo-order", "--reverse", "--diff-filter=ADR", "-M", `-l${RENAME_LIMIT}`, "--raw", "--no-abbrev", "-z",
      "--no-color", "--no-show-signature", `--format=%x00${MARK}%x00%H%x00%aE%x00%at`, range, "--"], { maxBuffer: 4 * LARGE });
    return parseRawLog(stdout.toString("utf8"));
  }
  // Moves recorded by Git (non-merge commits, rename detection) and identical files deleted and added again (movesOf),
  // oldest first: [{ sha, login, email, at, from, to, inferred? }]. base may be null for the whole history from head.
  async renames(base, head) { return movesOf(await this.changes(base, head)); }
  // The commit that the current branch's upstream (the shared branch) points to, or null without one.
  async upstream() {
    const { code, stdout } = await this.run(["rev-parse", "--verify", "--quiet", "@{upstream}^{commit}"], { codes: [1, 128] });
    const sha = code ? "" : stdout.toString("utf8").trim();
    return SHA.test(sha) ? sha : null;
  }
  // The non-merge commits reachable from head (and not from base), as a Set of SHAs.
  async reachable(base, head) {
    const range = base ? `${revision(base)}..${revision(head)}` : revision(head);
    const { stdout } = await this.run(["rev-list", "--no-merges", range, "--"], { maxBuffer: LARGE });
    return new Set(stdout.toString("utf8").split("\n").map(line => line.trim()).filter(sha => SHA.test(sha)));
  }
  // The newest first-parent ancestor of head committed at or before atMs (author time), or null: where a new device's
  // 30-day activity backfill starts.
  async commitBefore(head, atMs) {
    if (!Number.isSafeInteger(atMs) || atMs < 0) throw new TypeError("Invalid time.");
    const { stdout } = await this.run(["log", "-1", "--first-parent", "--no-color", "--no-show-signature", `--before=${Math.floor(atMs / 1000)}`, "--format=%H", revision(head), "--"]);
    const sha = stdout.toString("utf8").trim();
    return SHA.test(sha) ? sha : null;
  }
  // The oldest first-parent ancestor of head (the root commit), or null.
  async rootOf(head) {
    const { stdout } = await this.run(["log", "--first-parent", "--max-parents=0", "--no-color", "--no-show-signature", "--format=%H", revision(head), "--"]);
    const sha = stdout.toString("utf8").trim().split("\n").at(-1);
    return SHA.test(sha || "") ? sha : null;
  }
  // One page's history, newest first, following renames: author, time, subject, whether the message carries an
  // Assisted-by trailer, the page's path in that commit and its added/removed line counts. Used by review histories.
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
  // One note's commits, oldest first, following renames, in git.log's details shape ({ sha, email, login, at, parents,
  // message, paths }; paths holds the note's entry, its earlier name in oldPath): the changes of the diff view. At most
  // `limit` of the newest commits (up to 500).
  async noteLog(path, limit = 200) {
    const file = repoPath(path), count = Number.isSafeInteger(limit) ? Math.min(500, Math.max(1, limit)) : 200;
    const { stdout } = await this.run(["log", "--follow", "--no-merges", `-n${count}`, "-M", "--name-status", "-z", "--no-color", "--no-show-signature",
      `--format=%x00${MARK}%x00%H%x00%aE%x00%at%x00%P%x00%B`, "HEAD", "--", file], { maxBuffer: LARGE });
    return parseLog(stdout.toString("utf8"), true).reverse();
  }
  // paths (optional) limits the diff to those repository paths; give both names of a rename to keep it paired.
  async diff(base, head, paths = []) {
    const only = [...new Set(Array.from(paths || [], repoPath))];
    const { stdout } = await this.run(["diff", "--raw", "--no-abbrev", "-z", "-M", "--no-ext-diff", "--no-textconv", "--no-color", revision(base), revision(head), "--", ...only.map(path => `:(literal)${path}`)], { maxBuffer: LARGE });
    return parseRaw(stdout.toString("utf8"));
  }
  // A parent chain base -> ... -> head (oldest first, base excluded): consecutive entries are always parent and child,
  // so a large batch can be analyzed in exact parts at commit boundaries.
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
  // One cat-file process per call. check: true uses --batch-check and returns { present: true, size } instead of text.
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
      // Inactivity timeout: a large batch may stream for long, but a silent Git process never hangs the run.
      const arm = () => { clearTimeout(timer); timer = setTimeout(() => finish(gitFailure("cat-file", { killed: true }, stderr)), this.timeout); };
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
          // Read past an oversized object without keeping its bytes.
          body = { spec, type, size, remaining: size + 1, keep: type === "blob" && size <= this.maxBlob, parts: [] };
        }
      };
      child.stdout.on("data", chunk => { if (settled) return; arm(); try { take(chunk); } catch (error) { finish(error); } });
      child.stderr?.on("data", chunk => { if (stderr.length < 4096) stderr += chunk.toString("utf8"); });
      child.on("error", error => finish(gitFailure("cat-file", error, stderr)));
      child.on("close", code => {
        if (this.disposed) finish(disposedError());
        else if (index < list.length || body) finish(gitFailure("cat-file", { code: Number.isInteger(code) && code ? code : null }, stderr));
        else finish();
      });
      child.stdin.on("error", () => { /* Reported by close. */ });
      arm(); child.stdin.end(`${list.join("\n")}\n`);
    });
  }
  // ---- Statistics reads (0.1.0-dev.7) -------------------------------------------------------------------------------
  // Every non-merge commit that touches Markdown, committed in the window (ms; 0 leaves an end open), newest first, in
  // Git's commit-date order: [{ sha, at }] with `at` the author time (ms), by which callers sort commits into days.
  async dayIndex({ since = 0, until = 0, head = "HEAD" } = {}) {
    const { stdout } = await this.run(["log", "--no-merges", "--full-history", "--no-color", "--no-show-signature", "--format=%H %at", ...windowArgs(since, until), revision(head), "--", MARKDOWN], { maxBuffer: LARGE });
    const out = [];
    for (const line of stdout.toString("utf8").split("\n")) {
      const match = /^([0-9a-f]{40}|[0-9a-f]{64}) (\d+)$/.exec(line.trim());
      if (match) out.push({ sha: match[1], at: Number(match[2]) * 1000 });
    }
    return out;
  }
  // The patches of the same commits as dayIndex, read as one stream: `git log -p -U0 -M` of Markdown paths, parsed as it
  // arrives. `onCommit({ sha, email, login, at, message, files })` is called once per commit, newest first (Git's
  // commit-date order), and awaited before the stream goes on; a callback that throws stops the read with its error.
  // `files`: [{ path, oldPath, status: "A"|"M"|"D"|"R", hunks: [{ start, oldStart, removed: [lines], added: [lines] }],
  // oldBlob?, newBlob?, binary?, dropped?, cut? }]: `path` is the path in that commit (the deleted path for "D"),
  // `oldPath` the earlier name of a rename (the path itself for "M" and "D", "" for "A"), `start` the hunk's first line
  // in the new file and `oldStart` in the old one, `oldBlob` and `newBlob` the blob IDs of both versions ("" for none;
  // absent on a change without content, such as a pure rename). Messages end at NUL bytes, which Git never writes into
  // a message or a patch line, so no text of a message is ever read as a patch. `commits` (optional, full SHAs, as
  // dayIndex listed them) reads exactly those commits (`--no-walk --stdin`, by commit date like dayIndex) instead of
  // walking the window: an old window then costs no walk through the newer history. Resolves with { commits }.
  patchLog({ since = 0, until = 0, head = "HEAD", commits = null } = {}, onCommit) {
    return new Promise((resolve, reject) => {
      let args, child, listed = null;
      try {
        this.ready();
        if (typeof onCommit !== "function") throw new TypeError("patchLog needs a callback.");
        if (commits !== null) listed = [...new Set(Array.from(commits || [], sha => revision(sha, false)))];
        const flags = ["-p", "-U0", "-M", `-l${RENAME_LIMIT}`, "--full-index", "--no-merges", "--no-color", "--no-ext-diff", "--no-textconv", "--no-show-signature", "--src-prefix=a/", "--dst-prefix=b/",
          `--format=%x00${MARK}%x00%H%x00%aE%x00%at%x00%B%x00`];
        args = this.argv(listed ? ["log", "--no-walk", "--stdin", ...flags, "--", MARKDOWN] : ["log", ...flags, "--full-history", ...windowArgs(since, until), revision(head), "--", MARKDOWN]);
      } catch (error) { reject(error); return; }
      if (listed && !listed.length) { resolve({ commits: 0 }); return; }
      try { child = this.spawn(this.gitPath, args, { env: gitEnv(), windowsHide: true, stdio: [listed ? "pipe" : "ignore", "pipe", "pipe"] }); }
      catch (error) { reject(gitFailure("log", error)); return; }
      this.children.add(child);
      if (listed) { child.stdin.on("error", () => { /* Reported by close. */ }); child.stdin.end(`${listed.join("\n")}\n`); }
      const started = Date.now(), decoder = new StringDecoder("utf8"), queue = [], ready = [];
      let queued = 0, paused = false, working = false, exit = null, settled = false, timer = null, stderr = "", count = 0, slice = Date.now();
      // Parser state: the line being read (a cut line keeps its head), the header text of a commit until its sixth NUL,
      // and the commit, file and hunk being filled.
      let partial = "", cutting = false, header = null, commit = null, file = null, hunk = null;
      const finish = error => {
        if (settled) return;
        settled = true; clearTimeout(timer); this.children.delete(child);
        if (this.logger) {
          this.logger.perf?.("git.log-patch", Date.now() - started);
          if (error && !this.disposed && error.code !== "ORBIT_GIT_DISPOSED") this.logger.warn?.("git.failed", { command: "log-patch", code: error.code ?? null });
        }
        if (error) { try { child.kill(); } catch { /* Already exited. */ } reject(this.disposed ? disposedError() : error); }
        else resolve({ commits: count });
      };
      // Inactivity timeout while Git owes output; never while the parser holds Git back (paused) or works.
      const arm = () => { clearTimeout(timer); if (!settled && !paused) timer = setTimeout(() => finish(gitFailure("log", { killed: true }, stderr)), this.timeout); };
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
          // A hunk that ends early (Git's own output never does): what follows is read as headers.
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
      // Text in, whole lines out. A patch line whose text (after its +/- sign) is longer than PATCH_LINE keeps its head
      // and drops the rest; header lines (they start with a NUL, or continue a message) are never cut, up to PATCH_HEADER.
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
      const pace = async () => { if (Date.now() - slice >= PATCH_SLICE) { await later(); slice = Date.now(); } if (!paused && !exit) arm(); };
      const pump = async () => {
        if (working || settled) return;
        working = true;
        try {
          while (!settled && (queue.length || ready.length)) {
            if (ready.length) { clearTimeout(timer); await onCommit(ready.shift()); await pace(); continue; }
            const chunk = queue.shift(); queued -= chunk.length;
            feed(decoder.write(chunk));
            await pace();
            if (paused && queued < PATCH_QUEUE / 4 && !settled) { paused = false; child.stdout.resume(); arm(); }
          }
          if (!settled && exit) {
            if (this.disposed) { finish(disposedError()); return; }
            if (exit.code !== 0) { finish(gitFailure("log", { code: exit.code, signal: exit.signal, killed: Boolean(exit.signal) }, stderr)); return; }
            feed(decoder.end());
            if (header !== null) throw unexpected("log");
            if (partial) { const value = partial; partial = ""; line(value, cutting); }
            closeCommit();
            while (!settled && ready.length) { clearTimeout(timer); await onCommit(ready.shift()); await pace(); }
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
  // Every addition, deletion and rename of non-merge commits committed in the window (ms; 0 leaves an end open), oldest
  // first by commit date, in changes()' shape ({ sha, email, login, at, changes: [{ status, path, oldPath, oldBlob,
  // newBlob }] }), all paths. The output of a window is parsed a slice at a time, yielding to the event loop after
  // PATCH_SLICE ms, so a busy window never holds the interface thread (0.1.0-dev.7: the statistics' test for moves that
  // Git did not pair reads the days of one chunk with a lookback).
  async fileEvents({ since = 0, until = 0, head = "HEAD" } = {}) {
    const { stdout } = await this.run(["log", "--no-merges", "--full-history", "--date-order", "--reverse", "--diff-filter=ADR", "-M", `-l${RENAME_LIMIT}`, "--raw", "--no-abbrev", "-z",
      "--no-color", "--no-show-signature", `--format=%x00${MARK}%x00%H%x00%aE%x00%at`, ...windowArgs(since, until), revision(head), "--"], { maxBuffer: 4 * LARGE });
    const tokens = stdout.toString("utf8").split("\0"), commits = [];
    let current = null, slice = Date.now();
    for (let i = 0; i < tokens.length; i++) {
      if ((i & 1023) === 0 && Date.now() - slice >= PATCH_SLICE) { await later(); slice = Date.now(); if (this.disposed) throw disposedError(); }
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
  // Whether Git ignores a repository path on this device (`git check-ignore -q`: the vault's rules, .git/info/exclude
  // and this device's global excludes, everything that keeps a file out of this device's commits; a tracked path is
  // never ignored). check-ignore refuses --literal-pathspecs and reads a leading ":" as pathspec magic, so the path goes
  // in as "./<path>". A path Git cannot judge (exit 128) fails like any Git error.
  async ignored(path) {
    const { code } = await this.run(["check-ignore", "-q", "--", `./${repoPath(path)}`], { codes: [1] });
    return code === 0;
  }
  // Non-Markdown files added by non-merge commits committed in the window, newest first: [{ sha, email, login, at,
  // paths }], commits without such files left out. A file that arrived by a rename is not added. `exclude` names
  // folders (repository paths, any letter case) whose files are no one's attachments, such as the store, so Git leaves
  // them out of its answer.
  async addedFiles({ since = 0, until = 0, head = "HEAD", exclude = [] } = {}) {
    const skip = [...new Set(Array.from(exclude || [], repoPath))].map(path => `:(exclude,literal,icase)${path}`);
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

// Obsidian Git keeps gitPath device-local (app local storage) in current versions and in data.json in older ones.
// A configured binary must be named git or git.exe and live outside the vault, so a synced setting cannot run a vault file.
function inside(folder, target) {
  const relative = paths.relative(paths.resolve(folder).toLowerCase(), paths.resolve(target).toLowerCase());
  return !relative || (relative !== ".." && !relative.startsWith(`..${paths.sep}`) && !paths.isAbsolute(relative));
}
function trustedGit(value, app) {
  if (typeof value !== "string" || !value.trim() || /[\0\r\n]/.test(value)) return null;
  const candidate = value.trim();
  if (!/^git(?:\.exe)?$/i.test(candidate.split(/[\\/]/).at(-1))) return null;
  if (/^git(?:\.exe)?$/i.test(candidate)) return candidate;
  if (!paths.isAbsolute(candidate)) return null;
  try {
    const base = app?.vault?.adapter?.getBasePath?.();
    if (typeof base === "string" && base) {
      const real = value => { try { return fs.realpathSync(value); } catch { return value; } };
      if ([candidate, real(candidate)].some(target => [base, real(base)].some(folder => inside(folder, target)))) return null;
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

// Watches the repository's HEAD and current branch ref and calls onChange when either moves. One poller per repository
// serves every plugin of the app (0.1.0: Identity's moves, Comments and Notify each watched on their own before): it lives
// on globalThis under a versioned key, and the last unsubscribe stops it. While the window is hidden (document.hidden)
// it does not poll; it checks at once when the window shows again. Returns the unsubscribe function.
const HEAD_WATCHERS = "__orbitHeadWatchers1";
function watchHead({ root, fs: files = fs, interval = 2000, onChange }) {
  const period = Number.isFinite(interval) && interval >= 100 ? interval : 2000;
  // A custom fs (tests) gets a watcher of its own.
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
  // Ref names come from HEAD; Git forbids "..", but never let a damaged HEAD point the watcher outside the repository.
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
      if (changed) for (const listener of [...subscribers]) {
        try { const result = listener?.(); if (typeof result?.catch === "function") result.catch(() => {}); } catch { /* The watcher never throws. */ }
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

module.exports = { GitHistory, gitBinary, useGitLogger, watchHead, movesOf, parseRawLog, RENAME_LIMIT };
