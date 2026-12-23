import childProcess from "node:child_process";
import nodeFs from "node:fs";
import nodeOs from "node:os";
import nodePath from "node:path";

import { DEFAULT_NOW } from "./clock.mjs";
import { printsAs } from "./print.mjs";
import { QUIET_GIT_CONFIG } from "./quiet-git.cjs";

export const TEAM_BRANCH = "collab";
const SEED_LOGIN = "seed";
const OUTPUT_LIMIT_BYTES = 256 * 1024 * 1024;
const WRITING = new Set([
  "add", "am", "apply", "branch", "checkout", "cherry-pick", "clean", "clone", "commit", "commit-graph", "commit-tree", "fetch", "gc", "init", "maintenance",
  "merge", "mv", "pull", "push", "read-tree", "rebase", "reset", "restore", "revert", "rm", "stash", "switch", "tag", "update-index", "update-ref", "write-tree",
]);
const HOLDS_INDEX = new Set(["add", "checkout", "commit", "merge", "mv", "read-tree", "reset", "restore", "rm", "stash", "switch", "update-index", "write-tree"]);

let gitBinary = null;
export function realGit() {
  if (gitBinary) return gitBinary;
  gitBinary = "git";
  if (process.platform === "darwin") {
    try {
      gitBinary = childProcess.execFileSync("/usr/bin/xcrun", ["-f", "git"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() || "git";
    } catch {}
  }
  return gitBinary;
}

export function subcommandOf(args) {
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] === "-c" || args[index] === "-C") index += 1;
    else if (!args[index].startsWith("-")) return { name: args[index], rest: args.slice(index + 1) };
  }
  return { name: "", rest: [] };
}

export function gitFailure(stderr, { code = 128, stdout = "" } = {}) {
  return Object.assign(new Error(`Command failed: git\n${stderr}`), { code, stderr, stdout, killed: false, signal: null });
}

export const GIT_FAILURES = Object.freeze({
  offline: () => gitFailure("fatal: unable to access 'https://github.com/acme/vault.git/': Could not resolve host: github.com\n"),
  timeout: () => gitFailure("fatal: unable to access 'https://github.com/acme/vault.git/': Operation too slow. Less than 1000 bytes/sec transferred the last 20 seconds\n"),
  hangUp: () => gitFailure("error: RPC failed; curl 56 Recv failure: Connection reset by peer\nfatal: the remote end hung up unexpectedly\n"),
  auth: () => gitFailure("fatal: Authentication failed for 'https://github.com/acme/vault.git/'\n"),
  rejected: () => gitFailure("To https://github.com/acme/vault.git\n ! [rejected]        collab -> collab (fetch first)\nerror: failed to push some refs to 'https://github.com/acme/vault.git'\n", { code: 1 }),
  locked: () => gitFailure("fatal: Unable to create '/vault/.git/index.lock': File exists.\n\nAnother git process seems to be running in this repository\n"),
  missing: () => Object.assign(new Error("spawn git ENOENT"), { code: "ENOENT", errno: -2, syscall: "spawn git", path: "git" }),
});

export function gitEnvironment(home) {
  const { GIT_DIR: _dir, GIT_WORK_TREE: _tree, GIT_INDEX_FILE: _index, NODE_TEST_CONTEXT: _test, ...inherited } = process.env;
  return {
    ...inherited, HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: nodePath.join(home, ".config"), GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: nodePath.join(home, "gitconfig"),
    GIT_TERMINAL_PROMPT: "0", LC_ALL: "C",
  };
}

const templates = new Map();
const templateFolders = new Set();
process.once("exit", () => { for (const folder of templateFolders) nodeFs.rmSync(folder, { recursive: true, force: true }); });

function run(cwd, env, args, input) {
  return childProcess.execFileSync(realGit(), args, { cwd, env, input, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], maxBuffer: OUTPUT_LIMIT_BYTES });
}

function writeTree(folder, files) {
  for (const [relative, content] of Object.entries(files)) {
    const at = nodePath.join(folder, ...relative.split("/"));
    nodeFs.mkdirSync(nodePath.dirname(at), { recursive: true });
    nodeFs.writeFileSync(at, content);
  }
}

function templateOf(files, branch) {
  const key = JSON.stringify([branch, files]);
  const known = templates.get(key);
  if (known) return known;
  const root = nodeFs.realpathSync.native(nodeFs.mkdtempSync(nodePath.join(nodeOs.tmpdir(), "orbit-git-seed-")));
  templateFolders.add(root);
  const home = nodePath.join(root, "home");
  nodeFs.mkdirSync(home);
  const env = { ...gitEnvironment(home), GIT_AUTHOR_DATE: DEFAULT_NOW, GIT_COMMITTER_DATE: DEFAULT_NOW };
  nodeFs.writeFileSync(env.GIT_CONFIG_GLOBAL, QUIET_GIT_CONFIG);
  const seed = nodePath.join(root, "seed");
  const remote = nodePath.join(root, "remote.git");
  run(root, env, ["init", "-q", "--bare", "-b", branch, remote]);
  run(root, env, ["init", "-q", "-b", branch, seed]);
  writeTree(seed, files);
  run(seed, env, ["add", "-A"]);
  run(seed, env, ["-c", `user.name=${SEED_LOGIN}`, "-c", `user.email=${SEED_LOGIN}@users.noreply.github.com`, "-c", "commit.gpgsign=false", "commit", "-q", "--allow-empty", "-m", "seed"]);
  run(seed, env, ["push", "-q", remote, branch]);
  const clone = nodePath.join(root, "clone");
  run(root, env, ["clone", "-q", remote, clone]);
  const template = { remote, clone, tip: run(remote, env, ["rev-parse", branch]).trim() };
  templates.set(key, template);
  return template;
}

export function createGitLab(t, { files = { "README.md": "init\n" }, branch = TEAM_BRANCH } = {}) {
  const root = nodeFs.realpathSync.native(nodeFs.mkdtempSync(nodePath.join(nodeOs.tmpdir(), "orbit-git-")));
  const home = nodePath.join(root, "home");
  nodeFs.mkdirSync(home);
  const env = gitEnvironment(home);
  nodeFs.writeFileSync(env.GIT_CONFIG_GLOBAL, QUIET_GIT_CONFIG);
  const remote = nodePath.join(root, "remote.git");
  const template = templateOf(files, branch);
  nodeFs.cpSync(template.remote, remote, { recursive: true, preserveTimestamps: true });
  const git = (cwd, ...args) => run(cwd, env, args);
  const quiet = (cwd, ...args) => {
    try {
      return git(cwd, ...args);
    } catch {
      return null;
    }
  };

  const lab = {
    root,
    env,
    branch,
    remote,
    git,
    clone(login, name = login) {
      const folder = nodePath.join(root, name);
      if (lab.tip() === template.tip) {
        nodeFs.cpSync(template.clone, folder, { recursive: true, preserveTimestamps: true });
        const config = nodePath.join(folder, ".git", "config");
        nodeFs.writeFileSync(config, nodeFs.readFileSync(config, "utf8").replace(template.remote, remote));
      } else git(root, "clone", "-q", remote, folder);
      nodeFs.appendFileSync(nodePath.join(folder, ".git", "config"), `[user]\n\tname = ${login}\n\temail = ${login}@users.noreply.github.com\n[commit]\n\tgpgsign = false\n`);
      return folder;
    },
    head: cwd => git(cwd, "rev-parse", "HEAD").trim(),
    tip: () => git(remote, "rev-parse", branch).trim(),
    remoteText: relative => quiet(remote, "show", `${branch}:${relative}`),
    remotePaths: () => git(remote, "ls-tree", "-r", "-z", "--name-only", branch).split("\0").filter(Boolean).sort(),
    push(login, files, { message = `${login} changes ${Object.keys(files).join(", ")}`, at } = {}) {
      const folder = nodePath.join(root, `elsewhere-${login}`);
      if (!nodeFs.existsSync(folder)) lab.clone(login, `elsewhere-${login}`);
      git(folder, "pull", "-q", "--ff-only", "origin", branch);
      for (const [relative, content] of Object.entries(files)) {
        if (content === null) git(folder, "rm", "-q", "--", relative);
        else writeTree(folder, { [relative]: content });
      }
      git(folder, "add", "-A");
      const dated = at === undefined ? env : { ...env, GIT_AUTHOR_DATE: new Date(at).toISOString(), GIT_COMMITTER_DATE: new Date(at).toISOString() };
      run(folder, dated, ["commit", "-q", "-m", message]);
      git(folder, "push", "-q", "origin", branch);
      return lab.head(folder);
    },
    locks() {
      const found = [];
      const walk = folder => {
        for (const entry of nodeFs.readdirSync(folder, { withFileTypes: true })) {
          const at = nodePath.join(folder, entry.name);
          if (entry.isDirectory()) { if (entry.name !== "objects") walk(at); } else if (entry.name.endsWith(".lock")) found.push(nodePath.relative(root, at));
        }
      };
      for (const entry of nodeFs.readdirSync(root, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const inside = nodePath.join(root, entry.name, ".git");
        if (entry.name.endsWith(".git")) walk(nodePath.join(root, entry.name));
        else if (nodeFs.existsSync(inside)) walk(inside);
      }
      return found.sort();
    },
    dispose: () => nodeFs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }),
  };
  t?.after?.(lab.dispose);
  return printsAs(lab, () => `Git lab ${root}`);
}

export function createGitRunner(gate, { cwd, env, now = null }) {
  const running = new Set();
  const leaveIndexLocked = index => {
    const lock = `${index ?? nodePath.join(cwd, ".git", "index")}.lock`;
    nodeFs.writeFileSync(lock, "");
    if (now) nodeFs.utimesSync(lock, now() / 1000, now() / 1000);
  };
  const start = (args, options, input) => new Promise((resolve, reject) => {
    const dated = now ? { GIT_COMMITTER_DATE: new Date(now()).toISOString(), GIT_AUTHOR_DATE: new Date(now()).toISOString() } : {};
    const child = childProcess.execFile(realGit(), args, { ...options, env: { ...dated, ...(options.env ?? env) } }, (error, stdout, stderr) => {
      running.delete(child);
      if (error) reject(Object.assign(error, { stdout, stderr }));
      else resolve({ stdout, stderr });
    });
    running.add(child);
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });

  function execFile(file, args, options, callback) {
    const { name, rest } = subcommandOf(args);
    const input = [];
    let killed = false;
    let real = null;
    const write = WRITING.has(name) || (name === "hash-object" && rest.includes("-w"));
    const whole = async () => {
      if (killed) throw Object.assign(new Error("The Git command was stopped before it began"), { killed: true, code: null, signal: "SIGTERM" });
      const work = start(args, { cwd, ...options }, Buffer.concat(input));
      real = [...running].at(-1);
      return work;
    };
    const half = HOLDS_INDEX.has(name) ? () => leaveIndexLocked(options?.env?.GIT_INDEX_FILE) : write ? () => {} : null;
    gate.perform({ op: `git ${name}`, target: rest.join(" "), write }, { whole, half, turn: true }).then(
      ({ stdout, stderr }) => callback(null, stdout, stderr),
      error => callback(error, error.stdout ?? Buffer.alloc(0), Buffer.isBuffer(error.stderr) ? error.stderr : Buffer.from(String(error.stderr ?? ""))),
    );
    return {
      stdin: { on() {}, write: data => { input.push(Buffer.from(data)); return true; }, end: data => { if (data !== undefined && data !== null) input.push(Buffer.from(data)); } },
      kill: signal => { killed = true; return real?.kill(signal) ?? true; },
    };
  }
  return {
    execFile,
    running: () => running.size,
    stopAll: () => { for (const child of running) child.kill("SIGKILL"); },
  };
}
