import fs from "node:fs";
import path from "node:path";
import { scratch, require, installWindow, configSyncFor, countingGit, trust, notices, syncFile, sha256 } from "./config-fixtures.mjs";

const OrbitSyncPlugin = require("../src/plugin");
const { mutating } = require("../src/git");
const REGISTRY = ["rolled-back", "startup-done", "config-handoff", "loaded-at", "locks", "reloading"].map(name => Symbol.for(`orbit-sync.${name}`));
const SELF = "orbit-sync", RELOADING = Symbol.for("orbit-sync.reloading"), LOADED_AT = Symbol.for("orbit-sync.loaded-at");

export const SYNC = "Tools/obsidian/sync.json", MANIFEST = "Tools/obsidian/collaboration-plugins.json", LIST = ".obsidian/community-plugins.json", APP = ".obsidian/app.json";
export const file = (id, name = "main.js") => `.obsidian/plugins/${id}/${name}`;
export const never = () => new Promise(() => {});

export function build(id, version) {
  const texts = { "main.js": `${id} ${version}\n`, "manifest.json": JSON.stringify({ id, name: id, version }), "styles.css": `.${id} { --v: ${version}; }\n` };
  return { files: Object.fromEntries(Object.entries(texts).map(([name, text]) => [file(id, name), text])), assets: Object.fromEntries(Object.entries(texts).map(([name, text]) => [name, sha256(text)])) };
}
export const listOf = versions => ({ [MANIFEST]: JSON.stringify({ plugins: Object.fromEntries(Object.entries(versions).map(([id, version]) => [id, { assets: build(id, version).assets }])) }) });
export const release = versions => ({ ...Object.assign({}, ...Object.entries(versions).map(([id, version]) => build(id, version).files)), ...listOf(versions) });

const readable = text => { try { return JSON.parse(text); } catch { return null; } };

function pluginsLikeObsidian(s, dir, { enabled, fails, app }) {
  const textOf = (id, name) => s.read(dir, file(id, name));
  const plugins = {
    plugins: {}, manifests: {}, enabledPlugins: new Set(enabled), loadingPluginId: null, evaluated: [],
    isEnabled: () => true,
    async loadManifests() {
      for (const id of enabled) {
        const manifest = readable(textOf(id, "manifest.json"));
        if (manifest) plugins.manifests[id] = { ...manifest, dir: `.obsidian/plugins/${id}` }; else delete plugins.manifests[id];
      }
    },
    async enablePlugin(id) {
      if (plugins.plugins[id]) return true;
      const main = textOf(id, "main.js"), version = main?.trim().split(" ").at(-1) || "";
      plugins.evaluated.push(`${id} ${version}`);
      if (!main || fails(id, version) === "broken file") return false;
      plugins.plugins[id] = { manifest: { ...plugins.manifests[id] }, version, started: false, onExternalSettingsChange: async () => {} };
      if (fails(id, version)) return false;
      plugins.plugins[id].started = true;
      return true;
    },
    async disablePlugin(id) {
      const plugin = plugins.plugins[id];
      if (id === SELF && plugin) app.closeSelf?.();
      if (plugin?.stuck) return;
      delete plugins.plugins[id];
    },
  };
  return plugins;
}

export function createTeam(files) {
  const s = scratch(), restore = installWindow(), devices = [];
  const restartApp = () => { globalThis[REGISTRY[0]]?.clear(); for (const key of REGISTRY.slice(1)) delete globalThis[key]; trust.clearTrustCaches(); notices.length = 0; };
  restartApp();
  s.commit(s.maint, "team", { ".gitignore": ".obsidian/plugins/*/data.json\n.obsidian/plugins/orbit-sync/config-state.json\n.obsidian/plugins/orbit-sync/device.json\n", ...files });
  s.git(s.maint, "push", "-q", "origin", "collab");
  const push = (message, changes, author = null) => {
    s.git(s.maint, "pull", "-q", "--ff-only", "origin", "collab");
    const id = s.commit(s.maint, message, changes, author);
    s.git(s.maint, "push", "-q", "origin", "collab");
    return id;
  };
  const remote = p => { try { return s.git(s.remote, "show", `collab:${p}`); } catch { return null; } };
  const team = {
    s, push, remote, restartApp,
    lastAuthor: p => s.git(s.remote, "log", "-1", "--format=%an: %s", "collab", "--", p).trim(),
    device(name, options = {}) {
      const login = options.login || name, dir = s.clone(name);
      s.git(dir, "config", "user.name", login);
      s.git(dir, "config", "user.email", options.email || `${login}@users.noreply.github.com`);
      const device = openDevice(team, dir, login, options);
      devices.push(device);
      return device;
    },
    async copyOf(device, name) {
      const dir = path.join(s.root, name);
      await fs.promises.cp(device.dir, dir, { recursive: true });
      const copy = openDevice(team, dir, device.login, device.options);
      devices.push(copy);
      return copy;
    },
    cleanup() { for (const device of devices) device.close(); restore(); s.cleanup(); },
  };
  return team;
}

function openDevice(team, dir, login, options = {}) {
  const { enabled = [], members = [], fails = () => "", local = {}, appVersion = "1.15.1" } = options, { s } = team;
  const device = {
    dir, login, options, fails, members, appVersion,
    open() {
      const { git, calls } = countingGit(dir, s.env), app = {}, plugins = pluginsLikeObsidian(s, dir, { enabled: [...enabled, SELF], fails: (...args) => device.fails(...args), app });
      const made = configSyncFor(dir, { git, login, members: device.members, plugins, engine: { git } }), { config, plugin } = made, logged = [];
      Object.setPrototypeOf(plugin, OrbitSyncPlugin.prototype);
      const log = Object.fromEntries(["info", "warn", "error"].map(level => [level, (event, data) => logged.push([level, event, data])]));
      Object.assign(made.app, { loadLocalStorage: () => null, saveLocalStorage() {} });
      Object.assign(made.app.workspace, { getActiveFile: () => null, iterateAllLeaves() {} });
      Object.assign(plugin.local, { fetchSeconds: 10, ...local });
      Object.assign(plugin, { log: { ...log, perf() {}, span: () => ({ end() {} }) }, active: true, lastInput: 0, configSync: config, claim() {}, layoutSync: null });
      plugins.plugins[SELF] = { manifest: { id: SELF, version: readable(s.read(dir, file(SELF, "manifest.json")))?.version || "" }, version: s.read(dir, file(SELF))?.trim().split(" ").at(-1) || "", started: true };
      plugin.engine = plugin.createEngine(dir, "git");
      plugin.engine.git = git;
      plugin.engine.stopped = false;
      plugin.engine.armCommit = () => {};
      plugin.syncsDevice = () => true;
      config.running = false;
      config.idle = () => true;
      config.apiVersion = () => device.appVersion;
      app.closeSelf = () => { plugin.engine.stop(); config.stop(); };
      Object.assign(device, { git, calls, config, plugin, plugins, engine: plugin.engine, adapter: made.adapter, logged });
      return device;
    },
    read: p => s.read(dir, p),
    write: (p, text) => s.write(dir, p, text),
    pullOnly() {
      const before = s.git(dir, "rev-parse", "HEAD").trim(), changedSince = to => s.git(dir, "diff", "--name-only", "--no-renames", before, to).split("\n").filter(Boolean);
      s.git(dir, "fetch", "-q", "origin", "collab");
      const changed = changedSince("origin/collab"), dirty = s.git(dir, "diff", "--name-only").split("\n").filter(p => changed.includes(p));
      if (dirty.length) s.git(dir, "checkout", "-q", "HEAD", "--", ...dirty);
      s.git(dir, "merge", "-q", "--ff-only", "origin/collab");
      return { before, changed };
    },
    status: () => s.git(dir, "status", "--porcelain", "--untracked-files=no").split("\n").filter(Boolean),
    record: () => readable(s.read(dir, ".git/orbit-sync/held-config.json")),
    async settle() {
      for (let round = 0; round < 40; round++) {
        const queue = device.config.queue;
        await queue;
        await new Promise(resolve => setImmediate(resolve));
        if (device.config.queue === queue) return;
      }
    },
    async reloads() {
      for (let round = 0; round < 10 && device.config.reloads.size; round++) {
        const own = [...device.config.reloads.keys()].join() === SELF, seen = device.plugins.evaluated.length;
        await device.config.runReloads();
        if (own) await device.restarted(seen);
        await device.settle();
      }
    },
    async restarted(seen) {
      const until = Date.now() + 30000;
      while (Date.now() < until && (device.config.reloadingNow || (!device.config.reloads.has(SELF) && (device.plugins.evaluated.length === seen || globalThis[RELOADING])))) await new Promise(resolve => setTimeout(resolve, 10));
    },
    async cycle(reason = "manual", { reloads = true } = {}) { await device.engine.cycle(reason); await device.settle(); if (reloads) await device.reloads(); return device; },
    async loadPlugins() {
      await device.plugins.loadManifests();
      for (const id of enabled) { await device.plugins.enablePlugin(id); (globalThis[LOADED_AT] ||= new Map()).set(id, Date.now()); }
    },
    async start(order = "as plugin.boot() starts them", { reloads = true } = {}) {
      await device.loadPlugins();
      await device.config.ensureState();
      const seen = device.plugins.evaluated.length;
      if (await device.config.finishOwnUpdate()) { await device.restarted(seen); return device; }
      if (order === "settings first") { await device.config.start(); await device.settle(); await device.engine.cycle("startup"); }
      else if (order === "engine first") { await device.engine.cycle("startup"); await device.config.start(); }
      else await Promise.all([device.config.start(), device.engine.cycle("startup")]);
      await device.settle();
      if (reloads) await device.reloads();
      return device;
    },
    close() { try { device.engine.stop(); device.config.stop(); } catch {} },
    async quit({ clean = true } = {}) {
      if (clean) await device.config.saveTrustMemo();
      device.close();
      await new Promise(resolve => setTimeout(resolve, 20));
      team.restartApp();
    },
    async restart(order, options) { await device.quit(options); device.open(); return device.start(order, options); },
    crashBefore(count) {
      let left = count, die = null;
      const state = { dead: false, over: false, writes: 0 }, died = new Promise(resolve => { die = resolve; });
      const guard = (target, name, counts = () => true) => {
        const original = target[name].bind(target);
        target[name] = (...args) => {
          if (state.dead) return never();
          if (state.over || !counts(args)) return original(...args);
          if (left-- <= 0) { state.dead = true; die(); return never(); }
          state.writes += 1;
          return original(...args);
        };
      };
      guard(device.engine, "writeJson", ([rel]) => rel !== trust.TRUST_MEMO_FILE);
      guard(device.config, "putFile");
      guard(device.git, "run", ([args]) => mutating(args));
      guard(device.git, "chunked", ([args]) => mutating(args));
      return { state, async during(work) { await Promise.race([work(), died]); state.over = !state.dead; } };
    },
  };
  return device.open();
}

export const eachOrder = ["settings first", "engine first", "as plugin.boot() starts them"];
export { notices, syncFile };
