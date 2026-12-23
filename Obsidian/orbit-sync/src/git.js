"use strict";

const fs = require("node:fs");
const nodePath = require("node:path");
const { createHash } = require("node:crypto");
const { INHERITED_GIT_ENV } = require("../../orbit-core/node/git-binary");

const PROMPT_ENV = {
  GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never", GIT_ASKPASS: "", SSH_ASKPASS: "",
  GIT_EDITOR: "true", GIT_MERGE_AUTOEDIT: "no", LC_ALL: "C",
};
const CHUNK = 6000, MUTATING_TIMEOUT_MS = 120000, MAINTENANCE_TIMEOUT_MS = 300000;
const TIMEOUT_TICK_MS = 5000, SLEEP_JUMP_MS = 30000, ENDING_GRACE_MS = 10000, BLOB_BATCH = 200, BLOB_BATCH_BYTES = 64 * 1048576;
const OID_RE = /^[0-9a-f]{40}$/i, NOREPLY = /^(?:\d+\+)?([^@]+)@users\.noreply\.github\.com$/i;
const UNSAFE = new Set(["__proto__", "prototype", "constructor"]);
const MUTATING = new Set([
  "merge", "checkout", "checkout-index", "commit", "update-index", "reset", "rm",
  "read-tree", "write-tree", "commit-tree", "update-ref", "hook", "maintenance", "commit-graph",
]);
const ERR_LINE = /^ ?(?:remote: )?(fatal:|error:|!|ssh:|Permission denied|Host key verification failed|Git is not installed|Git timed out)/;
const AUTH_RE = new RegExp(
  "Authentication failed|could not read (Username|Password)|terminal prompts disabled"
  + "|Permission denied \\(publickey|invalid credentials|HTTP Basic: Access denied"
  + "|returned error: 40[13]|Repository not found",
  "i",
);
const REJECTED_RE = /non-fast-forward|fetch first|cannot lock ref|failed to update ref|stale info|\[rejected\]|\[remote rejected\]|Updates were rejected/i;
const OFFLINE_RE = new RegExp(
  "Could not resolve host|unable to access|Failed to connect|Connection (timed out|refused|reset)"
  + "|Network is unreachable|Operation timed out|early EOF|unexpected disconnect|Could not read from remote repository"
  + "|SSL_|gnutls|schannel|TLS|timed out|The remote end hung up|RPC failed; curl \\d+|RPC failed; HTTP 5\\d\\d"
  + "|returned error: (?:5\\d\\d|429)|HTTP2 framing layer|expected flush after ref listing"
  + "|expected 'acknowledgments'|Operation too slow",
  "i",
);
const NO_COMMIT_YET = /^fatal: Not a valid object name HEAD$/m;
const FILE_ERROR_RE = /^(?:fatal|error): (?:(?:unable to|cannot|could not|failed to) (?:unlink|open|l?stat|remove|(?:write|read|create) (?:file|directory|symlink|leading directories))\b|(?:open|l?stat|unlink)\()/i;
const LOCK_RE = /Unable to create '(.+\.lock)': File exists\b/i;

const pathKey = v => String(v).normalize("NFC").toLowerCase();
const blobOid = (data, length) => createHash(length === 64 ? "sha256" : "sha1").update(`blob ${data.length}\0`).update(data).digest("hex");
const lfBytes = data => Buffer.from(data.toString("latin1").replace(/\r\n/g, "\n"), "latin1");
function bytesForBlob(data, oid) {
  if (blobOid(data, oid.length) === oid) return data;
  if (!data.includes(13)) return null;
  const normalized = lfBytes(data);
  return blobOid(normalized, oid.length) === oid ? normalized : null;
}
const isObj = v => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const lf = v => String(v).replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
const cmdOf = args => { let i = 0; while (args[i] === "-c") i += 2; return args[i]; };
const WRITES_FILES = new Set(["merge", "checkout"]);
const mutating = args => MUTATING.has(cmdOf(args)) || (cmdOf(args) === "hash-object" && args.includes("-w"));

function loginOf(email, name, members = [], { strict = false } = {}) {
  const m = NOREPLY.exec(String(email || "").trim());
  if (strict && m) return m[1].toLowerCase();
  const keys = m ? [m[1]] : [String(name || "").trim(), String(email || "").split("@")[0]];
  const hit = members.find(x => [x.id, x.label].some(v => v && keys.some(k => k && String(v).toLowerCase() === k.toLowerCase())));
  return strict ? (hit ? String(hit.id).toLowerCase() : "") : (hit ? String(hit.id) : keys.find(Boolean) || "unknown");
}

class GitError extends Error {
  constructor(message, { code = null, stderr = "", stdout = "", args = [] } = {}) {
    super(message);
    Object.assign(this, { name: "GitError", code, stderr, stdout, args });
  }
}

function classify(text) {
  const lines = String(text || "").split(/\r?\n/).filter(l => ERR_LINE.test(l));
  if (lines.some(l => FILE_ERROR_RE.test(l))) return "";
  const v = lines.join("\n");
  if (/hook declined|pre-receive hook|protected branch|GH006|GH013/i.test(v)) return "";
  if (/^Git timed out/m.test(v)) return "timeout";
  if (/Host key verification failed/i.test(v)) return "hostkey";
  if (AUTH_RE.test(v)) return "auth";
  const local = lines.filter(l => !/^ ?remote: /.test(l)).join("\n");
  const lock = LOCK_RE.exec(local);
  if (lock) return /[\\/]index\.lock$/i.test(lock[1]) && !/cannot lock ref/i.test(local) ? "locked" : "reflock";
  if (REJECTED_RE.test(v)) return "rejected";
  if (OFFLINE_RE.test(v)) return "offline";
  if (/^(?:fatal|error): another git process\b/im.test(local)) return "locked";
  if (/would be overwritten by (merge|checkout)|untracked working tree files would be/i.test(v)) return "dirty";
  return "";
}

function awakeDeadline(limitMs, onExpire, clock, progress) {
  let awake = 0, last = clock.now(), sched = Math.min(TIMEOUT_TICK_MS, limitMs), h = null, stopped = false;
  const arm = () => { h = clock.setTimeout(tick, sched); h?.unref?.(); };
  const tick = () => {
    if (stopped) return;
    const now = clock.now(), dt = Math.max(0, now - last);
    last = now;
    awake += dt > sched + SLEEP_JUMP_MS ? sched : dt;
    if (awake >= limitMs) { stopped = true; onExpire(); return; }
    sched = Math.min(TIMEOUT_TICK_MS, limitMs - awake);
    arm();
  };
  const restart = () => {
    if (stopped) return;
    awake = 0;
    last = clock.now();
    clock.clearTimeout(h);
    arm();
  };
  progress?.on?.("data", restart);
  arm();
  return () => { stopped = true; clock.clearTimeout(h); progress?.off?.("data", restart); };
}

function chunksOf(paths, limit = CHUNK) {
  const out = [];
  let batch = [], size = 0;
  for (const p of paths) {
    if (batch.length && size + p.length + 3 > limit) { out.push(batch); batch = []; size = 0; }
    batch.push(p);
    size += p.length + 3;
  }
  if (batch.length) out.push(batch);
  return out;
}

const parseGitdir = (cwd, raw) => { const m = /^gitdir:\s*(.+)$/m.exec(raw); return m ? nodePath.resolve(cwd, m[1].trim()) : ""; };
const parseHead = raw => {
  const s = raw.trim();
  if (OID_RE.test(s)) return { oid: s.toLowerCase() };
  const ref = s.startsWith("ref:") ? s.slice(4).trim() : "";
  return ref && !ref.includes("..") ? { ref } : null;
};
const packedOid = (text, ref) => {
  for (const l of text.split(/\r?\n/)) {
    if (l.length > 41 && l[40] === " " && l.slice(41).trim() === ref && OID_RE.test(l.slice(0, 40))) return l.slice(0, 40).toLowerCase();
  }
  return "";
};

function readHeadOidSync(cwd) {
  if (typeof cwd !== "string" || !cwd) return "";
  const rd = p => fs.readFileSync(p, "utf8");
  try {
    let dir = nodePath.join(cwd, ".git");
    const st = fs.statSync(dir);
    if (st.isFile()) { dir = parseGitdir(cwd, rd(dir)); if (!dir) return ""; }
    else if (!st.isDirectory()) return "";
    const head = parseHead(rd(nodePath.join(dir, "HEAD")));
    if (!head) return "";
    if (head.oid) return head.oid;
    let common = dir;
    try { const c = rd(nodePath.join(dir, "commondir")).trim(); if (c) common = nodePath.resolve(dir, c); } catch {}
    for (const base of [dir, common]) {
      try { const v = rd(nodePath.join(base, ...head.ref.split("/"))).trim(); if (OID_RE.test(v)) return v.toLowerCase(); } catch {}
    }
    return packedOid(rd(nodePath.join(common, "packed-refs")), head.ref);
  } catch {}
  return "";
}

const MADE = /^(?:commit\b|(?:cherry-pick|revert|am): (?!fast-forward$))/, MADE_AGAIN = / \((?:pick|reword|edit|squash|fixup|continue)\): /;

const catIn = (git, flag, specs) => git.run(["cat-file", flag], { input: Buffer.from(`${specs.join("\n")}\n`, "utf8"), ok: [0] });

async function catCheck(git, specs, fmt = "") {
  if (!specs.length) return [];
  return (await catIn(git, fmt ? `--batch-check=${fmt}` : "--batch-check", specs)).stdout.toString("utf8").split("\n");
}

async function committedHere(git, head, p) {
  const sha = await git.trimmed(["log", "-1", "--format=%H", head, "--", p]);
  const moves = sha ? await git.text(["log", "--walk-reflogs", "-n", "1000", "--format=%H%x00%ae%x00%ce%x00%gs", "HEAD", "--"], { ok: [0, 128] }) : "";
  return moves.split("\n").map(line => line.split("\0")).some(([at, author, committer, move]) => at === sha && (MADE.test(move) || (author === committer && MADE_AGAIN.test(move))));
}

async function versionInHistory(git, head, blobs) {
  if (!blobs.size || ![...blobs.values()].every(Boolean)) return false;
  if (blobs.size === 1) {
    const [[p, oid]] = blobs;
    return Boolean((await git.text(["log", "-1", "--format=%H", `--find-object=${oid}`, head, "--", p], { ok: [0] })).trim());
  }
  const paths = [...blobs.keys()];
  const commits = (await git.text(["rev-list", head, "--", ...paths], { ok: [0] })).split("\n").filter(s => OID_RE.test(s));
  for (let i = 0; i < commits.length; i += 128) {
    const batch = commits.slice(i, i + 128);
    const oids = await catCheck(git, batch.flatMap(s => paths.map(p => `${s}:${p}`)), "%(objectname)");
    if (batch.some((_, n) => paths.every((p, j) => oids[n * paths.length + j] === blobs.get(p)))) return true;
  }
  return false;
}

async function catBatch(git, specs, type = "blob") {
  const out = new Map();
  if (!specs.length) return out;
  const { stdout } = await catIn(git, "--batch", specs);
  let at = 0;
  for (const spec of specs) {
    const end = stdout.indexOf(10, at);
    if (end < 0) break;
    const m = /^[0-9a-f]+ (\w+) (\d+)$/.exec(stdout.subarray(at, end).toString("utf8"));
    at = end + 1;
    if (!m) continue;
    const size = Number(m[2]);
    if (at + size > stdout.length) break;
    if (m[1] === type) out.set(spec, Buffer.from(stdout.subarray(at, at + size)));
    at += size + 1;
  }
  return out;
}

async function catBlobs(git, specs, { maxBytes = 2 * 1048576, batchBytes = BLOB_BATCH_BYTES } = {}) {
  const out = new Map(), list = [...new Set(specs)].filter(s => !/[\r\n]/.test(s));
  for (const s of specs) {
    if (!/[\r\n]/.test(s)) continue;
    const r = await git.run(["cat-file", "blob", s], { ok: [0, 128] });
    if (r.code === 0 && r.stdout.length <= maxBytes) out.set(s, r.stdout);
  }
  if (!list.length) return out;
  const lines = await catCheck(git, list), wanted = [];
  list.forEach((spec, i) => {
    const m = /^[0-9a-f]+ blob (\d+)$/.exec(lines[i] || "");
    if (m && Number(m[1]) <= maxBytes) wanted.push({ spec, size: Number(m[1]) });
  });
  let batch = [], bytes = 0;
  const flush = async () => {
    if (!batch.length) return;
    for (const [k, v] of await catBatch(git, batch)) out.set(k, v);
    batch = [];
    bytes = 0;
  };
  for (const item of wanted) {
    if (batch.length && (batch.length >= BLOB_BATCH || bytes + item.size > batchBytes)) await flush();
    batch.push(item.spec);
    bytes += item.size;
  }
  await flush();
  return out;
}

async function listTree(git, tree, flags, paths, { ok = [0, 128] } = {}) {
  const out = [];
  for (const batch of chunksOf(paths)) {
    const r = await git.run(["ls-tree", ...flags, "-z", tree, "--", ...batch], { ok });
    if (r.code !== 0 && !NO_COMMIT_YET.test(r.stderr)) throw new GitError(r.stderr.trim() || "git ls-tree failed", { code: r.code, stderr: r.stderr, args: ["ls-tree"] });
    for (const entry of r.stdout.toString("utf8").split("\0")) if (entry) out.push(entry);
  }
  return out;
}

async function lsTreeBlobs(git, tree, paths, options) {
  const out = new Map();
  for (const entry of await listTree(git, tree, [], paths, options)) {
    const m = /^(\d+) (?:blob|commit) ([0-9a-f]+)\t([\s\S]+)$/.exec(entry);
    if (m) out.set(m[3], { mode: m[1], sha: m[2] });
  }
  return out;
}

async function lsTreeNames(git, tree, paths) { return new Set(await listTree(git, tree, ["-r", "--name-only"], paths)); }

function parseMergeTree(raw) {
  const fields = raw.split("\0"), stages = new Map(), joined = [];
  let i = 1;
  for (; fields[i]; i++) {
    const m = /^(\d+) ([0-9a-f]+) (\d)\t([\s\S]+)$/.exec(fields[i]);
    if (!m) continue;
    if (!stages.has(m[4])) stages.set(m[4], {});
    stages.get(m[4])[m[3]] = { mode: m[1], sha: m[2] };
  }
  for (i++; fields[i];) {
    const count = Number(fields[i++]);
    if (!Number.isInteger(count) || count < 0 || i + count + 2 > fields.length) break;
    if (count === 1 && fields[i + count] === "Auto-merging" && !stages.has(fields[i])) joined.push(fields[i]);
    i += count + 2;
  }
  return { tree: fields[0], stages, joined };
}

function parseStatus(raw) {
  const fields = raw.split("\0"), entries = [];
  for (let i = 0; i < fields.length; i++) {
    const f = fields[i];
    if (f.length < 4) continue;
    const e = { x: f[0], y: f[1], path: f.slice(3) };
    if ("RC".includes(e.x) || "RC".includes(e.y)) e.from = fields[++i];
    entries.push(e);
  }
  return oncePerPath(entries);
}

function oncePerPath(entries) {
  const gone = new Set(entries.flatMap(e => (e.x === "R" ? [e.from] : e.x === "D" ? [e.path] : [])));
  const back = new Set(entries.filter(e => e.x === "?" && gone.has(e.path)).map(e => e.path));
  if (!back.size) return entries;
  return entries.filter(e => e.x !== "D" || !back.has(e.path)).map(e => {
    if (back.has(e.path)) return { ...e, x: "M", y: "M" };
    return back.has(e.from) ? { x: "A", y: e.y, path: e.path } : e;
  });
}

function nameStatus(fields) {
  const added = [], modified = [], deleted = [], paths = [], named = [];
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const st = fields[i][0], p = fields[i + 1];
    if (st === "R" || st === "C") {
      const to = fields[i + 2] ?? p;
      i++;
      if (st === "R") { deleted.push(p); paths.push(p); }
      added.push(to); paths.push(to); named.push(to);
      continue;
    }
    (st === "A" ? added : st === "D" ? deleted : modified).push(p);
    paths.push(p); named.push(p);
  }
  return { added, modified, deleted, paths, named };
}

function rawChanges(fields) {
  const names = [], entries = [], side = (mode, sha) => (/^0+$/.test(mode) ? null : { mode, sha });
  for (let i = 0; i < fields.length;) {
    const [oldMode, newMode, oldSha, newSha, st] = fields[i++].slice(1).split(" "), p = fields[i++], was = side(oldMode, oldSha), now = side(newMode, newSha);
    names.push(st, p);
    if (/^[RC]/.test(st)) {
      const to = fields[i++];
      names.push(to);
      if (st[0] === "R") entries.push({ path: p, was, now: null });
      entries.push({ path: to, was: null, now });
    } else entries.push({ path: p, was, now });
  }
  return { ...nameStatus(names), entries };
}

async function treeChanges(git, from, to) { return rawChanges(await git.fields(["diff-tree", "-r", "-M", "--raw", "-z", "--ignore-submodules=none", from, to])); }

async function ensureWrite(fsp, file, data, opts) {
  await fsp.mkdir(nodePath.dirname(file), { recursive: true });
  await fsp.writeFile(file, data, opts);
}

async function copyFileSafe(fsp, src, dst) {
  await fsp.mkdir(nodePath.dirname(dst), { recursive: true });
  await fsp.copyFile(src, dst);
}

async function gitShow(git, spec) {
  const r = await git.run(["show", spec], { ok: [0, 128] });
  return r.code === 0 ? r.stdout : null;
}

async function isAncestor(git, a, b) {
  const env = { GIT_NO_REPLACE_OBJECTS: "1", GIT_GRAFT_FILE: "" };
  try { return (await git.run(["merge-base", "--is-ancestor", a, b], { ok: [0, 1, 128], env })).code === 0; }
  catch { return false; }
}

async function readHeadOid(cwd) {
  if (typeof cwd !== "string" || !cwd) return "";
  const fsp = fs.promises, rd = p => fsp.readFile(p, "utf8");
  try {
    let dir = nodePath.join(cwd, ".git");
    const st = await fsp.stat(dir);
    if (st.isFile()) { dir = parseGitdir(cwd, await rd(dir)); if (!dir) return ""; }
    else if (!st.isDirectory()) return "";
    const head = parseHead(await rd(nodePath.join(dir, "HEAD")));
    if (!head) return "";
    if (head.oid) return head.oid;
    let common = dir;
    try { const c = (await rd(nodePath.join(dir, "commondir"))).trim(); if (c) common = nodePath.resolve(dir, c); } catch {}
    for (const base of [dir, common]) {
      try { const v = (await rd(nodePath.join(base, ...head.ref.split("/")))).trim(); if (OID_RE.test(v)) return v.toLowerCase(); } catch {}
    }
    return packedOid(await rd(nodePath.join(common, "packed-refs")), head.ref);
  } catch {}
  return "";
}

async function revParseHead(git) {
  const fast = await readHeadOid(git?.cwd);
  if (fast) return fast;
  try {
    const out = (await git.text(["rev-parse", "--verify", "HEAD"], { ok: [0, 128] })).trim();
    return OID_RE.test(out) ? out.toLowerCase() : "";
  } catch { return ""; }
}

function createGit({
  execFile, cwd, binary = "git", env = {}, timeout = 60000,
  mutatingTimeout = MUTATING_TIMEOUT_MS, maintenanceTimeout = MAINTENANCE_TIMEOUT_MS, land = work => work(),
  clock = { now: () => Date.now(), setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: id => clearTimeout(id) },
}) {
  const base = { ...env, ...PROMPT_ENV };
  for (const name of Object.keys(env)) if (INHERITED_GIT_ENV.includes(name.toUpperCase())) delete base[name];
  const pos = (v, fb) => (Number.isFinite(v) && v > 0 ? v : fb);
  const tRead = pos(timeout, 60000), tWrite = pos(mutatingTimeout, MUTATING_TIMEOUT_MS), tMaint = pos(maintenanceTimeout, MAINTENANCE_TIMEOUT_MS);
  const limitFor = (args, l) => (
    Number.isFinite(l) && l > 0 ? l
      : !mutating(args) ? tRead
        : ["maintenance", "commit-graph"].includes(cmdOf(args)) ? tMaint : tWrite
  );
  function run(args, { input = null, timeout: limit = null, ok = [0], literal = true, env: extra = null, config = [], signal = null } = {}) {
    const transfer = args[0] === "fetch" || args[0] === "push";
    const full = [
      "-c", "core.quotepath=false", "-c", "color.ui=false", "-c", "advice.detachedHead=false",
      ...config.flatMap(x => ["-c", x]), ...(literal ? ["--literal-pathspecs"] : []),
      ...(transfer ? [args[0], "--progress", ...args.slice(1)] : args),
    ];
    const opts = { cwd, env: extra ? { ...base, ...extra } : base, encoding: "buffer", maxBuffer: 256 * 1048576, windowsHide: true };
    return new Promise((resolve, reject) => {
      let child, settled = false, expired = false, ending = false, stop = () => {};
      const end = async () => {
        if (settled || ending) return;
        ending = true;
        stop();
        const started = await startedBy(child);
        if (settled) return;
        signalAll(child, started, "SIGTERM");
        stop = awakeDeadline(ENDING_GRACE_MS, () => {
          signalAll(child, started, "SIGKILL");
          for (const pipe of [child.stdout, child.stderr]) pipe?.destroy();
        }, clock);
      };
      try {
        child = execFile(binary, full, opts, (err, stdout, stderr) => {
          settled = true;
          stop();
          signal?.removeEventListener("abort", end);
          const code = err ? (typeof err.code === "number" ? err.code : null) : 0;
          const out = { code, stdout: stdout || Buffer.alloc(0), stderr: (stderr || Buffer.alloc(0)).toString("utf8") };
          const complete = code === 0 && child?.stdout?.readableEnded !== false;
          if (ending && !complete) {
            const [what, reason] = expired ? ["timed out", "TIMEOUT"] : ["was stopped", "STOPPED"];
            reject(new GitError(`Git ${what}: git ${args[0]}`, { code: reason, stderr: out.stderr, args }));
            return;
          }
          if (err && code === null) {
            const missing = err.code === "ENOENT";
            reject(new GitError(missing ? "Git is not installed or not found" : err.message, { code: missing ? "ENOENT" : null, stderr: out.stderr, args }));
            return;
          }
          if (!ok.includes(code)) {
            const t = out.stdout.toString("utf8");
            reject(new GitError((out.stderr || t).trim() || `git ${args[0]} failed (${code})`, { code, stderr: out.stderr, stdout: t, args }));
            return;
          }
          resolve(out);
        });
      } catch (err) {
        reject(new GitError(err.message, { code: err.code || null, args }));
        return;
      }
      if (!settled) {
        stop = awakeDeadline(limitFor(args, limit), () => { expired = true; void end(); }, clock, transfer ? child?.stderr : null);
        signal?.addEventListener("abort", end, { once: true });
      }
      child?.stdin?.on?.("error", () => {});
      if (input !== null) child?.stdin?.end(input);
      else child?.stdin?.end();
    });
  }
  const inTurn = (args, { queued = false, ...opts } = {}) => (!queued && WRITES_FILES.has(cmdOf(args)) ? land(() => run(args, opts)) : run(args, opts));
  const text = async (args, opts) => (await run(args, opts)).stdout.toString("utf8");
  const trimmed = async (args, opts) => (await text(args, opts)).trim();
  const fields = async (args, opts) => (await text(args, opts)).split("\0").filter(Boolean);
  const chunked = async (args, paths, opts) => { for (const batch of chunksOf(paths)) await inTurn([...args, "--", ...batch], opts); };
  const plain = (file, args) => new Promise(r => {
    try {
      execFile(file, args, { cwd, encoding: "utf8", timeout: 10000, windowsHide: true, maxBuffer: 16 * 1048576 }, (e, out) => r(e && !out ? null : String(out || "")));
    } catch { r(null); }
  });
  async function startedBy(child) {
    if (!child.pid || child.exitCode !== null || child.signalCode !== null) return [];
    if (process.platform === "win32") {
      await plain("taskkill", ["/PID", String(child.pid), "/T", "/F"]);
      return [];
    }
    const children = new Map();
    for (const row of ((await plain("ps", ["-axo", "pid=,ppid="])) || "").split("\n")) {
      const [pid, parent] = row.trim().split(/\s+/).map(Number);
      if (pid && parent) children.set(parent, [...(children.get(parent) || []), pid]);
    }
    const found = [child.pid];
    for (const pid of found) found.push(...(children.get(pid) || []));
    return found.slice(1);
  }
  function signalAll(child, started, signal) {
    try { child.kill(signal); } catch {}
    for (const pid of started) { try { process.kill(pid, signal); } catch {} }
  }
  async function running(root = cwd) {
    if (process.platform === "win32") {
      const l = await plain("tasklist", ["/FO", "CSV", "/NH"]);
      return l === null ? null : /^"git(?:-[\w-]+)?\.exe"/im.test(l);
    }
    const l = await plain("ps", ["-axo", "pid=,comm="]);
    if (l === null) return null;
    const pids = l.split("\n").map(x => /^\s*(\d+)\s+(.*)$/.exec(x)).filter(m => m && /(?:^|\/)git(?:-[\w-]+)?$/.test(m[2].trim())).map(m => m[1]);
    if (!pids.length) return false;
    const f = await plain("lsof", ["-a", "-d", "cwd", "-Fn", "-p", pids.join(",")]);
    if (f === null) return true;
    const found = f.split("\n").filter(x => x.startsWith("n")).map(x => x.slice(1));
    if (found.length < (f.match(/^p\d+/gm) || []).length) return true;
    const inside = x => x === root || x.startsWith(root.endsWith("/") ? root : `${root}/`);
    let real = root;
    try { real = fs.realpathSync(root); } catch {}
    return found.some(x => inside(x) || x === real || x.startsWith(`${real}/`));
  }
  const identityStamp = files => require("../../orbit-core/node/git-config-stamp").identityStamp(cwd, { files, env: base }).catch(() => "");
  return { run: inTurn, text, trimmed, fields, chunked, running, land, cwd, binary, identityStamp };
}

module.exports = {
  createGit, classify, GitError, mutating, loginOf, NOREPLY, OID_RE, UNSAFE, isObj, lf, pathKey, blobOid, bytesForBlob, lfBytes, versionInHistory, committedHere,
  MUTATING_TIMEOUT_MS, MAINTENANCE_TIMEOUT_MS, TIMEOUT_TICK_MS, SLEEP_JUMP_MS, ENDING_GRACE_MS, BLOB_BATCH_BYTES,
  chunksOf, readHeadOid, readHeadOidSync, catCheck, catBatch, catBlobs, lsTreeBlobs, lsTreeNames,
  parseMergeTree, parseStatus, nameStatus, rawChanges, treeChanges, ensureWrite, copyFileSafe, gitShow, isAncestor, revParseHead,
};
