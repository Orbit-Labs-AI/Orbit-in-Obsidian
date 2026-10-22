"use strict";

// The Git command line through execFile: no shell, no prompts, Buffers for blob content, a timeout on every call.
// Desktop only; the engine receives this object, so a Node script can drive the same code against scratch repositories.
const PROMPT_ENV = { GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never", GIT_ASKPASS: "", SSH_ASKPASS: "", GIT_EDITOR: "true", GIT_MERGE_AUTOEDIT: "no", LC_ALL: "C" };
const CHUNK = 6000;

class GitError extends Error {
  constructor(message, { code = null, stderr = "", stdout = "", args = [] } = {}) {
    super(message); this.name = "GitError"; this.code = code; this.stderr = stderr; this.stdout = stdout; this.args = args;
  }
}

// Failure classes the engine reacts to; matched against Git's English messages (LC_ALL=C), and only against Git's own
// message lines (`fatal:`, `error:`, `!`, also as `remote:` lines and push --porcelain's `!` lines): file names that Git lists below a message never decide the class.
function classify(text) {
  const value = String(text || "").split(/\r?\n/).filter(line => /^ ?(?:remote: )?(fatal:|error:|!|ssh:|Permission denied|Git is not installed|Git timed out)/.test(line)).join("\n");
  if (/hook declined|pre-receive hook|protected branch|GH006|GH013/i.test(value)) return "";
  if (/Authentication failed|could not read (Username|Password)|terminal prompts disabled|Permission denied \(publickey|invalid credentials|HTTP Basic: Access denied|returned error: 40[13]|Repository not found/i.test(value)) return "auth";
  if (/non-fast-forward|fetch first|cannot lock ref|failed to update ref|stale info|\[rejected\]|\[remote rejected\]|Updates were rejected/i.test(value)) return "rejected";
  if (/Could not resolve host|unable to access|Failed to connect|Connection (timed out|refused|reset)|Network is unreachable|Operation timed out|early EOF|unexpected disconnect|Could not read from remote repository|SSL_|gnutls|schannel|TLS|timed out|The remote end hung up/i.test(value)) return "offline";
  if (/index\.lock|Unable to create .*\.lock|another git process/i.test(value)) return "locked";
  if (/would be overwritten by (merge|checkout)|untracked working tree files would be/i.test(value)) return "dirty";
  return "";
}

// createGit({ execFile, cwd, binary, env, timeout }) → { run, text, lines, chunked, binary, cwd }.
function createGit({ execFile, cwd, binary = "git", env = {}, timeout = 60000 }) {
  const base = { ...env, ...PROMPT_ENV };
  function run(args, { input = null, timeout: limit = timeout, ok = [0], literal = true, env: extra = null } = {}) {
    const full = ["-c", "core.quotepath=false", "-c", "color.ui=false", "-c", "advice.detachedHead=false", ...(literal ? ["--literal-pathspecs"] : []), ...args];
    return new Promise((resolve, reject) => {
      let child;
      try {
        child = execFile(binary, full, { cwd, env: extra ? { ...base, ...extra } : base, encoding: "buffer", maxBuffer: 256 * 1048576, timeout: limit, windowsHide: true }, (error, stdout, stderr) => {
          const code = error ? (typeof error.code === "number" ? error.code : null) : 0;
          const out = { code, stdout: stdout || Buffer.alloc(0), stderr: (stderr || Buffer.alloc(0)).toString("utf8") };
          if (error && code === null) {
            const message = error.code === "ENOENT" ? "Git is not installed or not found" : error.killed ? `Git timed out: git ${args[0]}` : error.message;
            reject(new GitError(message, { code: error.code === "ENOENT" ? "ENOENT" : error.killed ? "TIMEOUT" : null, stderr: out.stderr, args })); return;
          }
          if (!ok.includes(code)) { reject(new GitError((out.stderr || out.stdout.toString("utf8")).trim() || `git ${args[0]} failed (${code})`, { code, stderr: out.stderr, stdout: out.stdout.toString("utf8"), args })); return; }
          resolve(out);
        });
      } catch (error) { reject(new GitError(error.message, { code: error.code || null, args })); return; }
      if (input !== null) child.stdin?.end(input); else child.stdin?.end();
    });
  }
  const text = async (args, options) => (await run(args, options)).stdout.toString("utf8");
  const trimmed = async (args, options) => (await text(args, options)).trim();
  // NUL-separated output (-z) into strings.
  const fields = async (args, options) => (await text(args, options)).split("\0").filter(Boolean);
  // Pathspec-heavy commands in chunks, so Windows' command-line limit (32 767 characters) is never reached.
  async function chunked(args, paths, options) {
    let batch = [], size = 0;
    for (const path of paths) {
      if (batch.length && size + path.length + 3 > CHUNK) { await run([...args, "--", ...batch], options); batch = []; size = 0; }
      batch.push(path); size += path.length + 3;
    }
    if (batch.length) await run([...args, "--", ...batch], options);
  }
  return { run, text, trimmed, fields, chunked, cwd, binary };
}

module.exports = { createGit, classify, GitError };
