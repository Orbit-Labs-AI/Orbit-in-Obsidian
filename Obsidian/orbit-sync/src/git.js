"use strict";

const PROMPT_ENV = { GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never", GIT_ASKPASS: "", SSH_ASKPASS: "", GIT_EDITOR: "true", GIT_MERGE_AUTOEDIT: "no", LC_ALL: "C" };
const CHUNK = 6000;
const MUTATING_TIMEOUT_MS = 120000;
const MAINTENANCE_TIMEOUT_MS = 300000;
const TIMEOUT_TICK_MS = 5000;
const SLEEP_JUMP_MS = 30000;
const MUTATING = new Set(["merge", "checkout", "commit", "update-index", "reset", "rm", "read-tree", "write-tree", "commit-tree", "maintenance", "commit-graph"]);
function commandOf(args) {
  let index = 0;
  while (args[index] === "-c") index += 2;
  return args[index];
}
function mutating(args) {
  const command = commandOf(args);
  return MUTATING.has(command) || (command === "hash-object" && args.includes("-w"));
}

class GitError extends Error {
  constructor(message, { code = null, stderr = "", stdout = "", args = [] } = {}) {
    super(message); this.name = "GitError"; this.code = code; this.stderr = stderr; this.stdout = stdout; this.args = args;
  }
}

function classify(text) {
  const value = String(text || "").split(/\r?\n/).filter(line => /^ ?(?:remote: )?(fatal:|error:|!|ssh:|Permission denied|Host key verification failed|Git is not installed|Git timed out)/.test(line)).join("\n");
  if (/hook declined|pre-receive hook|protected branch|GH006|GH013/i.test(value)) return "";
  if (/^Git timed out/m.test(value)) return "timeout";
  if (/Host key verification failed/i.test(value)) return "hostkey";
  if (/Authentication failed|could not read (Username|Password)|terminal prompts disabled|Permission denied \(publickey|invalid credentials|HTTP Basic: Access denied|returned error: 40[13]|Repository not found/i.test(value)) return "auth";
  const local = value.split("\n").filter(line => !/^ ?remote: /.test(line)).join("\n");
  if (/Unable to create '[^'\n]*\.lock'/i.test(local)) return /Unable to create '[^'\n]*[\\/](?:index|[^'\n\\/]*\.git[\\/]index)\.lock'/i.test(local) && !/cannot lock ref/i.test(local) ? "locked" : "reflock";
  if (/non-fast-forward|fetch first|cannot lock ref|failed to update ref|stale info|\[rejected\]|\[remote rejected\]|Updates were rejected/i.test(value)) return "rejected";
  if (/Could not resolve host|unable to access|Failed to connect|Connection (timed out|refused|reset)|Network is unreachable|Operation timed out|early EOF|unexpected disconnect|Could not read from remote repository|SSL_|gnutls|schannel|TLS|timed out|The remote end hung up/i.test(value)) return "offline";
  if (/RPC failed; curl \d+|RPC failed; HTTP 5\d\d|returned error: (?:5\d\d|429)|HTTP2 framing layer|expected flush after ref listing|expected 'acknowledgments'|Operation too slow/i.test(value)) return "offline";
  if (/index\.lock|another git process/i.test(value)) return "locked";
  if (/would be overwritten by (merge|checkout)|untracked working tree files would be/i.test(value)) return "dirty";
  return "";
}

function awakeDeadline(limitMs, onExpire, clock) {
  let awake = 0, last = clock.now(), scheduled = Math.min(TIMEOUT_TICK_MS, limitMs), handle = null, stopped = false;
  const arm = () => { handle = clock.setTimeout(tick, scheduled); handle?.unref?.(); };
  const tick = () => {
    if (stopped) return;
    const now = clock.now(), elapsed = Math.max(0, now - last);
    last = now;
    awake += elapsed > scheduled + SLEEP_JUMP_MS ? scheduled : elapsed;
    if (awake >= limitMs) { stopped = true; onExpire(); return; }
    scheduled = Math.min(TIMEOUT_TICK_MS, limitMs - awake);
    arm();
  };
  arm();
  return () => { stopped = true; clock.clearTimeout(handle); };
}

function createGit({ execFile, cwd, binary = "git", env = {}, timeout = 60000, mutatingTimeout = MUTATING_TIMEOUT_MS, maintenanceTimeout = MAINTENANCE_TIMEOUT_MS, clock = { now: () => Date.now(), setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: id => clearTimeout(id) } }) {
  const base = { ...env, ...PROMPT_ENV };
  const readTimeout = Number.isFinite(timeout) && timeout > 0 ? timeout : 60000;
  const writeTimeout = Number.isFinite(mutatingTimeout) && mutatingTimeout > 0 ? mutatingTimeout : MUTATING_TIMEOUT_MS;
  const maintTimeout = Number.isFinite(maintenanceTimeout) && maintenanceTimeout > 0 ? maintenanceTimeout : MAINTENANCE_TIMEOUT_MS;
  function timeoutFor(args, limit) {
    if (Number.isFinite(limit) && limit > 0) return limit;
    if (!mutating(args)) return readTimeout;
    const cmd = commandOf(args);
    return cmd === "maintenance" || cmd === "commit-graph" ? maintTimeout : writeTimeout;
  }
  function run(args, { input = null, timeout: limit = null, ok = [0], literal = true, env: extra = null, config = [] } = {}) {
    const full = ["-c", "core.quotepath=false", "-c", "color.ui=false", "-c", "advice.detachedHead=false", ...config.flatMap(item => ["-c", item]), ...(literal ? ["--literal-pathspecs"] : []), ...args];
    const kill = timeoutFor(args, limit);
    return new Promise((resolve, reject) => {
      let child, settled = false, expired = false, stopDeadline = () => {};
      try {
        child = execFile(binary, full, { cwd, env: extra ? { ...base, ...extra } : base, encoding: "buffer", maxBuffer: 256 * 1048576, windowsHide: true }, (error, stdout, stderr) => {
          settled = true; stopDeadline();
          const code = error ? (typeof error.code === "number" ? error.code : null) : 0;
          const out = { code, stdout: stdout || Buffer.alloc(0), stderr: (stderr || Buffer.alloc(0)).toString("utf8") };
          if (error && code === null) {
            const message = error.code === "ENOENT" ? "Git is not installed or not found" : expired ? `Git timed out: git ${args[0]}` : error.message;
            reject(new GitError(message, { code: error.code === "ENOENT" ? "ENOENT" : expired ? "TIMEOUT" : null, stderr: out.stderr, args })); return;
          }
          if (!ok.includes(code)) { reject(new GitError((out.stderr || out.stdout.toString("utf8")).trim() || `git ${args[0]} failed (${code})`, { code, stderr: out.stderr, stdout: out.stdout.toString("utf8"), args })); return; }
          resolve(out);
        });
      } catch (error) { reject(new GitError(error.message, { code: error.code || null, args })); return; }
      if (!settled) stopDeadline = awakeDeadline(kill, () => { expired = true; try { child?.kill?.(); } catch { expired = false; } }, clock);
      child?.stdin?.on?.("error", () => {});
      if (input !== null) child?.stdin?.end(input); else child?.stdin?.end();
    });
  }
  const text = async (args, options) => (await run(args, options)).stdout.toString("utf8");
  const trimmed = async (args, options) => (await text(args, options)).trim();
  const fields = async (args, options) => (await text(args, options)).split("\0").filter(Boolean);
  async function chunked(args, paths, options) {
    let batch = [], size = 0;
    for (const path of paths) {
      if (batch.length && size + path.length + 3 > CHUNK) { await run([...args, "--", ...batch], options); batch = []; size = 0; }
      batch.push(path); size += path.length + 3;
    }
    if (batch.length) await run([...args, "--", ...batch], options);
  }
  const plain = (file, args) => new Promise(resolve => {
    try { execFile(file, args, { cwd, encoding: "utf8", timeout: 10000, windowsHide: true, maxBuffer: 16 * 1048576 }, (error, stdout) => resolve(error && !stdout ? null : String(stdout || ""))); }
    catch { resolve(null); }
  });
  async function running(root = cwd) {
    if (process.platform === "win32") {
      const list = await plain("tasklist", ["/FO", "CSV", "/NH"]);
      return list === null ? null : /^"git(?:-[\w-]+)?\.exe"/im.test(list);
    }
    const list = await plain("ps", ["-axo", "pid=,comm="]);
    if (list === null) return null;
    const pids = list.split("\n").map(line => /^\s*(\d+)\s+(.*)$/.exec(line)).filter(match => match && /(?:^|\/)git(?:-[\w-]+)?$/.test(match[2].trim())).map(match => match[1]);
    if (!pids.length) return false;
    const folders = await plain("lsof", ["-a", "-d", "cwd", "-Fn", "-p", pids.join(",")]);
    if (folders === null) return true;
    const found = folders.split("\n").filter(line => line.startsWith("n")).map(line => line.slice(1));
    if (found.length < (folders.match(/^p\d+/gm) || []).length) return true;
    const inside = folder => folder === root || folder.startsWith(root.endsWith("/") ? root : `${root}/`);
    let real = root;
    try { real = require("node:fs").realpathSync(root); } catch { real = root; }
    return found.some(folder => inside(folder) || folder === real || folder.startsWith(`${real}/`));
  }
  const configEnv = Object.freeze({
    GIT_CONFIG_GLOBAL: base.GIT_CONFIG_GLOBAL || "",
    GIT_CONFIG_NOSYSTEM: base.GIT_CONFIG_NOSYSTEM || "",
    GIT_CONFIG_NOGLOBAL: base.GIT_CONFIG_NOGLOBAL || "",
    HOME: base.HOME || "",
    XDG_CONFIG_HOME: base.XDG_CONFIG_HOME || "",
  });
  return { run, text, trimmed, fields, chunked, running, cwd, binary, configEnv };
}

module.exports = { createGit, classify, GitError, mutating, MUTATING_TIMEOUT_MS, MAINTENANCE_TIMEOUT_MS, TIMEOUT_TICK_MS, SLEEP_JUMP_MS };
