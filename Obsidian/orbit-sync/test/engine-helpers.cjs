"use strict";
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync, execFile } = require("node:child_process");
const { SyncEngine } = require("../src/engine");
const { createGit } = require("../src/git");

function settle() { return new Promise(resolve => setImmediate(resolve)); }

function fakeClock(start = 1_700_000_000_000) {
  let wall = start, awake = 0, sequence = 0;
  const timers = new Map();
  const clock = {
    now: () => wall,
    monotonic: () => awake,
    random: () => 0.5,
    setTimeout(fn, ms) { const id = ++sequence; timers.set(id, { at: wall + Math.max(0, Number(ms) || 0), fn, id }); return id; },
    clearTimeout(id) { timers.delete(id); },
    delays() { return [...timers.values()].map(timer => timer.at - wall).sort((a, b) => a - b); },
    pending() { return timers.size; },
    async advance(ms) {
      const end = wall + ms;
      for (;;) {
        const due = [...timers.values()].filter(timer => timer.at <= end).sort((a, b) => a.at - b.at || a.id - b.id)[0];
        if (!due) break;
        timers.delete(due.id);
        if (due.at > wall) { awake += due.at - wall; wall = due.at; }
        due.fn();
        await settle();
      }
      if (end > wall) { awake += end - wall; wall = end; }
      await settle();
    },
    sleep(ms, { timersPause = false } = {}) {
      wall += ms;
      if (timersPause) for (const timer of timers.values()) timer.at += ms;
    },
  };
  return clock;
}

function scratchRepos(prefix = "orbit-sync-engine-") {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const env = { ...process.env, HOME: root, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: path.join(root, "gitconfig"), GIT_TERMINAL_PROMPT: "0", LC_ALL: "C" };
  fs.writeFileSync(env.GIT_CONFIG_GLOBAL, "");
  const git = (cwd, ...args) => execFileSync("git", args, { cwd, env, encoding: "utf8", stdio: "pipe" });
  const remote = path.join(root, "remote.git");
  git(root, "init", "-q", "--bare", "-b", "collab", remote);
  const clone = login => {
    const dir = path.join(root, login);
    git(root, "clone", "-q", remote, dir);
    git(dir, "config", "user.name", login); git(dir, "config", "user.email", `${login}@users.noreply.github.com`); git(dir, "config", "commit.gpgsign", "false");
    return dir;
  };
  const write = (dir, rel, text) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); };
  const read = (dir, rel) => { try { return fs.readFileSync(path.join(dir, rel), "utf8"); } catch { return null; } };
  const maint = clone("maint");
  git(maint, "checkout", "-q", "-b", "collab");
  write(maint, "README.md", "init\n");
  write(maint, "notes/a.md", "a\n");
  git(maint, "add", "-A"); git(maint, "commit", "-q", "-m", "seed"); git(maint, "push", "-q", "-u", "origin", "collab");
  const bob = clone("bob");
  const remoteText = rel => { try { return git(remote, "show", `collab:${rel}`); } catch { return null; } };
  const head = dir => git(dir, "rev-parse", "HEAD").trim();
  const commitAs = (dir, message, files) => {
    git(dir, "pull", "-q", "--ff-only", "origin", "collab");
    for (const [rel, text] of Object.entries(files)) {
      if (text === null) git(dir, "rm", "-q", "--", rel); else write(dir, rel, text);
    }
    git(dir, "add", "-A"); git(dir, "commit", "-q", "-m", message); git(dir, "push", "-q", "origin", "collab");
  };
  return { root, env, git, remote, maint, bob, clone, write, read, remoteText, head, commitAs, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

const withoutOptions = args => args.slice(args.findIndex(arg => !arg.startsWith("-") && !/^[\w.]+=/.test(arg) && arg !== "-c"));

function gitWith(env, dir, before) {
  const spawn = (binary, args, options, callback) => {
    const failure = before(withoutOptions(args));
    if (!failure) return execFile(binary, args, options, callback);
    setImmediate(() => callback(failure, Buffer.alloc(0), Buffer.from(failure.stderr || "")));
    return { stdin: { on() {}, end() {} }, kill() {} };
  };
  return createGit({ execFile: spawn, cwd: dir, binary: "git", env });
}

function gitCalls(env, dir, calls) {
  const spawn = (binary, args, ...rest) => {
    const entry = withoutOptions(args);
    entry.full = args;
    calls.push(entry);
    return execFile(binary, args, ...rest);
  };
  return createGit({ execFile: spawn, cwd: dir, binary: "git", env });
}

function engineFor(s, dir, { hooks = {}, settings = {}, clock, calls = null, git = null } = {}) {
  const runner = git || (calls ? gitCalls(s.env, dir, calls) : createGit({ execFile, cwd: dir, binary: "git", env: s.env }));
  return new SyncEngine({ git: runner, fs: fs.promises, root: dir, hooks, settings: { fetchMs: 10000, auditDelayMs: 0, ...settings }, ...(clock ? { clock } : {}) });
}

module.exports = { fakeClock, scratchRepos, engineFor, gitCalls, gitWith, settle };
