import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { execFile, execFileSync } from "node:child_process";
import { describeApp, printsAs } from "../../orbit-testkit/print.mjs";
import { QUIET_GIT_CONFIG } from "../../orbit-testkit/quiet-git.cjs";

export const require = createRequire(import.meta.url);
const Module = require("node:module");
const originalLoad = Module._load;
export const notices = [];
class Setting {}

Module._load = function loadWithObsidian(request, parent, isMain) {
  if (request === "obsidian") {
    return new Proxy({
      Platform: { isDesktopApp: true, isMacOS: true },
      apiVersion: "1.15.1",
      Notice: class Notice { constructor(message) { notices.push(String(message)); } },
      Setting,
      setIcon() {},
    }, { get: (target, key) => (key in target ? target[key] : class {}) });
  }
  return originalLoad.call(this, request, parent, isMain);
};

export const { createGit } = require("../src/git");
export const trust = require("../src/trust");
export const policy = require("../src/config-policy");
export const memoStore = trust;
export const { ConfigSync } = require("../src/config-sync");
export const configApply = require("../src/config-apply");
const { GitRecords } = require("../src/git-records");

export function installWindow() {
  const previous = globalThis.window;
  globalThis.window = {
    setTimeout: (fn, ms) => { const id = setTimeout(fn, ms); id.unref?.(); return id; },
    clearTimeout: id => clearTimeout(id),
    addEventListener() {},
    removeEventListener() {},
  };
  return () => { if (previous === undefined) delete globalThis.window; else globalThis.window = previous; };
}

const opened = new Set();
export function dropUnsavedMemos() {
  for (const config of opened) config.memoDirty = false;
  opened.clear();
}

export function scratch() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-config-"));
  const env = { ...process.env, HOME: root, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: path.join(root, "gitconfig"), GIT_TERMINAL_PROMPT: "0", LC_ALL: "C" };
  fs.writeFileSync(env.GIT_CONFIG_GLOBAL, QUIET_GIT_CONFIG);
  const git = (cwd, ...args) => execFileSync("git", args, { cwd, env, encoding: "utf8", stdio: "pipe" });
  const remote = path.join(root, "remote.git");
  git(root, "init", "-q", "--bare", "-b", "collab", remote);
  const clone = login => {
    const dir = path.join(root, login);
    git(root, "clone", "-q", remote, dir);
    git(dir, "config", "user.name", login);
    git(dir, "config", "user.email", `${login}@users.noreply.github.com`);
    git(dir, "config", "commit.gpgsign", "false");
    return dir;
  };
  const write = (dir, rel, content) => {
    const full = path.join(dir, ...rel.split("/"));
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  };
  const read = (dir, rel) => { try { return fs.readFileSync(path.join(dir, ...rel.split("/")), "utf8"); } catch { return null; } };
  const commit = (dir, message, files = {}, author = null) => {
    for (const [rel, content] of Object.entries(files)) {
      if (content === null) git(dir, "rm", "-q", "--", rel);
      else write(dir, rel, content);
    }
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", message, ...(author ? ["--author", `${author} <${author}@users.noreply.github.com>`] : []));
    return git(dir, "rev-parse", "HEAD").trim();
  };
  const maint = clone("maint");
  git(maint, "checkout", "-q", "-b", "collab");
  commit(maint, "seed", { "README.md": "seed\n" });
  git(maint, "push", "-q", "-u", "origin", "collab");
  return { root, env, remote, maint, git, clone, write, read, commit, cleanup: () => { dropUnsavedMemos(); fs.rmSync(root, { recursive: true, force: true }); } };
}

export function countingGit(dir, env) {
  const calls = [];
  const git = createGit({ execFile: (binary, args, options, done) => { calls.push(args.filter(arg => !arg.startsWith("-c") && !/^core\.|^color\.|^advice\./.test(arg)).join(" ")); return execFile(binary, args, options, done); }, cwd: dir, binary: "git", env });
  return { git, calls };
}

export function diskAdapter(dir) {
  const full = rel => path.join(dir, ...rel.split("/"));
  return {
    removed: [],
    getBasePath: () => dir,
    exists: async rel => fs.existsSync(full(rel)),
    read: async rel => fs.promises.readFile(full(rel), "utf8"),
    append: async (rel, text) => fs.promises.appendFile(full(rel), text),
    async process(rel, change) {
      const before = await this.read(rel), next = change(before);
      if (before !== next) await this.write(rel, next);
      return next;
    },
    readBinary: async rel => { const bytes = await fs.promises.readFile(full(rel)); return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength); },
    write: async (rel, text) => { await fs.promises.mkdir(path.dirname(full(rel)), { recursive: true }); await fs.promises.writeFile(full(rel), text); },
    writeBinary: async (rel, buffer) => { await fs.promises.mkdir(path.dirname(full(rel)), { recursive: true }); await fs.promises.writeFile(full(rel), Buffer.from(buffer)); },
    mkdir: async rel => { await fs.promises.mkdir(full(rel), { recursive: true }); },
    copy: async (from, to) => { await fs.promises.copyFile(full(from), full(to)); },
    async remove(rel) { this.removed.push(rel); await fs.promises.rm(full(rel), { force: true }); },
    stat: async rel => { try { const stat = await fs.promises.stat(full(rel)); return { type: stat.isDirectory() ? "folder" : "file", size: stat.size, mtime: stat.mtimeMs, ctime: stat.ctimeMs }; } catch { return null; } },
    list: async rel => {
      const files = [], folders = [];
      if (!fs.existsSync(full(rel))) return { files, folders };
      for (const entry of fs.readdirSync(full(rel), { withFileTypes: true })) (entry.isDirectory() ? folders : files).push(rel ? `${rel}/${entry.name}` : entry.name);
      return { files, folders };
    },
  };
}

export function pluginManager(running = [], { manifests = {} } = {}) {
  const manager = {
    enabled: [], disabled: [],
    plugins: Object.fromEntries(running.map(id => [id, { manifest: { id, version: "1.0.0" } }])),
    enabledPlugins: new Set(running),
    manifests: { ...manifests },
    isEnabled: () => true,
    loadManifests: async () => {},
    async enablePlugin(id) { manager.enabled.push(id); manager.plugins[id] = { manifest: { id, version: "1.0.0" } }; return true; },
    async disablePlugin(id) { manager.disabled.push(id); delete manager.plugins[id]; },
  };
  for (const id of running) manager.manifests[id] ||= { id, version: "1.0.0", dir: `.obsidian/plugins/${id}` };
  return manager;
}

export function deviceEngine(dir, git) {
  const gitDir = path.join(dir, ".git"), records = new GitRecords({ fs: fs.promises, at: rel => path.join(gitDir, ...rel.split("/")), now: Date.now, log() {} });
  return {
    git,
    writes: [],
    async locate() { return gitDir; },
    readJson: (rel, parse) => records.read(rel, parse),
    openJson: (rel, parse) => records.open(rel, parse),
    async writeJson(rel, value) { this.writes.push(rel); await records.write(rel, value); },
  };
}

export function configSyncFor(dir, { git, login = "", members = [], plugins = pluginManager(), engine = null, identity = true } = {}) {
  const adapter = diskAdapter(dir);
  const api = { version: 1, getActor: () => login || null, getMembers: () => members };
  const app = {
    vault: { configDir: ".obsidian", adapter, on: () => ({}), offref() {}, getConfig: () => undefined },
    workspace: { on: () => ({}), offref() {}, trigger() {}, getLeavesOfType: () => [] },
    plugins,
    internalPlugins: { config: {}, getPluginById: () => null },
  };
  printsAs(app, describeApp);
  if (identity) plugins.plugins["orbit-identity"] ||= { api };
  const plugin = { app, manifest: { id: "orbit-sync", dir: ".obsidian/plugins/orbit-sync" }, engine: engine || deviceEngine(dir, git), local: { enabled: true }, render() {}, log: { info() {}, warn() {}, error() {} } };
  const config = new ConfigSync(plugin);
  config.running = true;
  opened.add(config);
  return { config, app, adapter, plugin };
}

export const syncFile = (maintainers, plugins = {}) => `${JSON.stringify({ schema: 1, maintainers, plugins }, null, 2)}\n`;
export const sha256 = text => trust.sha256(Buffer.from(text));
