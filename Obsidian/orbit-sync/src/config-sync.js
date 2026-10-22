"use strict";

// Shared Obsidian configuration through Git (R6). Obsidian's own files (app.json, appearance.json, the enabled plugin
// lists, hotkeys, property types, core plugin settings, themes, snippets and plugin builds) are tracked as they are.
// Plugin settings mix team and device values, so tools/obsidian/sync.json names each plugin's policy and
// tools/obsidian/plugins/<id>.json holds the shared values, merged into each device's data.json. Only the maintainers
// named in sync.json change the team configuration; on other devices a local change to a tracked file is undone and
// the shared state applied again. Everything applies live; a plugin whose build changed reloads when the user is idle.

const { Notice, Setting } = require("obsidian");
const { t } = require("../../orbit-collab-core/i18n");
const policy = require("./config-policy");
const { readJson, applyCommunityPlugins, applyCorePlugins, applyAppConfig, reloadPlugin, runStartup } = require("./config-apply");

const STATE_FILE = "config-state.json";
const IDLE_MS = 5000, RETRY_MS = 3000, CAPTURE_MS = 2000, ROLE_POLL_MS = 2000, ROLE_WAIT_MS = 120000;
// A revert within this window after this device applied shared state was caused by Obsidian rewriting a file it had
// just been told to change, not by the user: no notice.
const SELF_WRITE_MS = 15000;
// Orbit Identity first: the other Orbit plugins reacquire its API when it reloads.
const RELOAD_FIRST = ["orbit-identity"];

const messageOf = error => String(error?.message || error || "");

class ConfigSync {
  constructor(plugin) {
    this.plugin = plugin;
    this.app = plugin.app;
    this.sync = null;           // Parsed sync.json, or null.
    this.syncError = null;      // { error: "missing" | "invalid" | "newer", … }
    this.role = "unknown";      // "maintainer" | "member" | "unknown" (Orbit Identity has no actor yet).
    this.login = null;
    this.sharedList = null;     // community-plugins.json as last applied.
    this.failedPlugins = new Map();
    this.state = { schema: 1, base: {}, reported: {} };
    this.problems = new Map();  // key → translated message
    this.pending = new Map();
    this.reloads = new Map();   // plugin ID → { settings: boolean }
    this.captureTimers = new Map();
    this.timers = new Set();
    this.reloadTimer = null;
    this.lastKey = 0;
    this.lastApply = 0;
    this.noticeShown = false;
    this.startupDone = false;
    this.running = false;
    this.queue = Promise.resolve();
  }

  get configDir() { return this.app.vault.configDir || ".obsidian"; }
  get adapter() { return this.app.vault.adapter; }
  get selfId() { return this.plugin.manifest?.id || "orbit-sync"; }
  get stateFile() { return `${this.plugin.manifest?.dir || `${this.configDir}/plugins/${this.selfId}`}/${STATE_FILE}`; }

  // Serializes every apply, capture and reload so two never touch the same files at once.
  serial(task) {
    const run = this.queue.then(() => this.running ? task() : undefined);
    this.queue = run.catch(error => console.error("Orbit Sync: team settings", error));
    return run;
  }
  later(fn, ms) {
    const id = window.setTimeout(() => { this.timers.delete(id); fn(); }, ms);
    this.timers.add(id);
    return id;
  }

  async start() {
    if (this.running) return;
    this.running = true;
    this.onKey = () => { this.lastKey = Date.now(); };
    window.addEventListener("keydown", this.onKey, true);
    this.rawRef = this.app.vault.on("raw", path => this.onRaw(path));
    this.state = await this.loadState();
    await this.serial(async () => {
      await this.readSync();
      this.resolveRole();
      if (this.sync && this.role !== "unknown") await this.applyAll({ startup: true });
    });
    if (this.role === "unknown") this.waitForRole(Date.now());
    else void this.serial(() => this.startup());
  }

  stop() {
    this.running = false;
    if (this.onKey) window.removeEventListener("keydown", this.onKey, true);
    if (this.rawRef) this.app.vault.offref(this.rawRef);
    for (const id of this.timers) window.clearTimeout(id);
    for (const id of this.captureTimers.values()) window.clearTimeout(id);
    this.timers.clear(); this.captureTimers.clear(); this.reloads.clear();
    this.reloadTimer = null;
  }

  // ---- Shared description and role ----

  async readSync() {
    const path = policy.SYNC_FILE;
    this.problems.delete("sync");
    let text = null;
    try { if (await this.adapter.exists(path)) text = await this.adapter.read(path); }
    catch (error) { this.problems.set("sync", t("Could not read {path}: {error}", { path, error: messageOf(error) })); }
    if (text == null) { this.sync = null; this.syncError = { error: "missing" }; return; }
    const parsed = policy.parseSync(text);
    if (parsed.error) {
      this.sync = null; this.syncError = parsed;
      if (parsed.error === "invalid") this.problems.set("sync", t("{path} is invalid ({detail}); team settings are not applied until it is fixed.", { path, detail: parsed.detail }));
      return;
    }
    this.sync = parsed; this.syncError = null;
  }

  resolveRole() {
    const api = this.app.plugins?.plugins?.["orbit-identity"]?.api;
    const login = typeof api?.getActor === "function" ? api.getActor() : null;
    this.login = login || null;
    if (login) this.role = this.sync?.maintainers.includes(String(login).toLowerCase()) ? "maintainer" : "member";
    else if (this.role !== "member") this.role = "unknown";
  }

  // Orbit Identity names the actor after its first Git check. Until then nothing under the shared patterns is committed
  // or undone; without an actor after two minutes this device follows the team settings as a member.
  waitForRole(since) {
    this.later(() => {
      if (!this.running) return;
      this.resolveRole();
      if (this.role === "unknown" && Date.now() - since < ROLE_WAIT_MS) { this.waitForRole(since); return; }
      if (this.role === "unknown") this.role = "member";
      void this.serial(async () => { if (this.sync) await this.applyAll({ startup: true }); await this.startup(); });
    }, ROLE_POLL_MS);
  }

  maintainersLabel() {
    return (this.sync?.maintainers || policy.DEFAULT_MAINTAINERS).map(login => `@${login}`).join(", ");
  }

  undoNotice() {
    if (this.noticeShown) return;
    this.noticeShown = true;
    new Notice(t("Team settings are managed by {maintainers}; your change was undone.", { maintainers: this.maintainersLabel() }), 8000);
  }

  // ---- Engine hooks ----

  // paths: repository-relative strings, or { path, status } porcelain entries. Returns { stage, revert, held }: held
  // paths stay as they are on this device (device files under the configuration folder, untracked files under shared
  // patterns on a member's device, and all shared configuration while the role is unknown).
  // The engine may call this before start(): the description is read on demand, and while the role is unknown shared
  // configuration is held.
  async filterCommit(paths) {
    const entries = Array.isArray(paths) ? paths : [];
    if (!this.sync && !this.syncError) await this.readSync();
    if (!this.sync) return { stage: entries.map(entry => typeof entry === "string" ? entry : entry?.path).filter(Boolean), revert: [], held: [] };
    this.resolveRole();
    if (!this.sharedList) { const list = await readJson(this.adapter, `${this.configDir}/community-plugins.json`); if (Array.isArray(list)) this.sharedList = list; }
    const options = { configDir: this.configDir, enabled: new Set(this.sharedList || []) };
    if (this.role === "unknown") {
      const result = policy.filterPaths(entries, { ...options, maintainer: true });
      const shared = path => !!policy.classify(path, this.configDir);
      return { stage: result.stage.filter(path => !shared(path)), revert: [], held: [...result.held, ...result.stage.filter(shared)] };
    }
    const result = policy.filterPaths(entries, { ...options, maintainer: this.role === "maintainer" });
    // The text before the revert tells a real change from Obsidian rewriting a file it reads (format, new default keys).
    this.beforeRevert = new Map();
    for (const path of result.revert) {
      if (!path.endsWith(".json")) { this.beforeRevert.set(path, null); continue; }
      try { this.beforeRevert.set(path, await this.adapter.read(path)); } catch { this.beforeRevert.set(path, null); }
    }
    return result;
  }

  async afterRevert(paths) {
    if (!this.running || !Array.isArray(paths) || !paths.length) return;
    const before = this.beforeRevert || new Map();
    this.beforeRevert = null;
    const meaningful = [];
    for (const path of paths) if (await this.userChange(path, before.get(path))) meaningful.push(path);
    const caused = Date.now() - this.lastApply < SELF_WRITE_MS;
    await this.serial(() => this.applyPaths(paths, { reverted: true }));
    if (meaningful.length && !caused) this.undoNotice();
  }

  // A reverted JSON file counts as the user's change when a value the shared file holds was changed or removed; added
  // keys and formatting are Obsidian's own normalization (another version, first start).
  async userChange(path, text) {
    if (!path.endsWith(".json") || text == null) return true;
    let mine, shared;
    try { mine = JSON.parse(text); shared = JSON.parse(await this.adapter.read(path)); } catch { return true; }
    if (Array.isArray(shared) || Array.isArray(mine)) return !policy.same(mine, shared);
    if (!shared || typeof shared !== "object" || !mine || typeof mine !== "object") return !policy.same(mine, shared);
    return Object.keys(shared).some(key => !policy.same(mine[key], shared[key]));
  }

  // changed: an array of paths, or the engine's { changed, … } record.
  async afterIntegrate(changed) {
    const paths = Array.isArray(changed) ? changed : Array.isArray(changed?.changed) ? changed.changed : [];
    if (!this.running || !paths.length) return;
    await this.serial(() => this.applyPaths(paths, { reverted: false }));
  }

  // ---- Applying ----

  async applyPaths(paths, { reverted }) {
    const kinds = paths.map(path => policy.classify(path, this.configDir)).filter(Boolean);
    if (!kinds.length) return;
    if (kinds.some(kind => kind.kind === "managed" && kind.file === "sync")) {
      await this.readSync();
      this.resolveRole();
      if (this.sync && this.role !== "unknown") await this.applyAll({ startup: false });
      return;
    }
    if (!this.sync || this.role === "unknown") return;
    const names = new Set(kinds.filter(kind => kind.kind === "config").map(kind => kind.name));
    if (names.has("community-plugins.json")) await this.applyCommunity();
    if (names.has("core-plugins.json")) await this.applyCore();
    if (names.has("app.json") || names.has("appearance.json")) await this.applyApp();
    // Themes, snippet CSS, hotkeys, property types and core plugin settings: Obsidian reloads them itself when the
    // file changes on disk. The list of enabled snippets is in appearance.json, handled above.
    for (const id of new Set(kinds.filter(kind => kind.kind === "managed" && kind.file === "plugin").map(kind => kind.id))) await this.applySettings(id, { reverted });
    for (const id of new Set(kinds.filter(kind => kind.kind === "build").map(kind => kind.id))) await this.onBuildChanged(id);
    this.scheduleReloads();
    await this.saveState();
  }

  async applyAll({ startup }) {
    this.lastApply = Date.now();
    await this.applyCommunity();
    await this.applyCore();
    // At start Obsidian has just read app.json and appearance.json itself.
    if (!startup) await this.applyApp();
    for (const id of Object.keys(this.sync.plugins)) await this.applySettings(id, { reverted: false });
    this.scheduleReloads();
    await this.saveState();
  }

  async applyCommunity() {
    const list = await readJson(this.adapter, `${this.configDir}/community-plugins.json`);
    if (!Array.isArray(list)) return;
    this.sharedList = list;
    this.lastApply = Date.now();
    const result = await applyCommunityPlugins(this.app, list, { apiVersion: this.apiVersion(), self: this.selfId, failed: this.failedPlugins });
    const old = result.skipped.filter(item => item.reason === "version");
    if (old.length) {
      const text = old.map(item => t("Update Obsidian to {version} to use {plugin}.", { version: item.version, plugin: item.name })).join(" ");
      this.problems.set("plugins-version", text);
      // Reported once per plugin version, not at every start.
      const key = old.map(item => `${item.id}@${item.version}`).join(",");
      if (!this.state.reported[key]) { this.state.reported[key] = Date.now(); new Notice(text, 10000); }
    } else this.problems.delete("plugins-version");
    const missing = result.skipped.filter(item => item.reason === "missing").map(item => item.id);
    if (missing.length) this.pending.set("plugins-missing", t("Waiting for the files of {plugins}; they turn on when they arrive.", { plugins: missing.join(", ") }));
    else this.pending.delete("plugins-missing");
    if (result.failed.length) this.problems.set("plugins-failed", t("Could not turn on {plugins}.", { plugins: result.failed.map(item => item.id).join(", ") }));
    else this.problems.delete("plugins-failed");
  }

  async applyCore() {
    const value = await readJson(this.adapter, `${this.configDir}/core-plugins.json`);
    if (!value) return;
    this.lastApply = Date.now();
    await applyCorePlugins(this.app, value);
  }

  async applyApp() {
    this.lastApply = Date.now();
    const applied = await applyAppConfig(this.app);
    if (applied.includes("config")) this.pending.delete("app");
    else this.pending.set("app", t("Restart Obsidian to apply the shared app and appearance settings."));
  }

  apiVersion() {
    try { return require("obsidian").apiVersion || null; } catch { return null; }
  }

  pluginDir(id) {
    return this.app.plugins?.manifests?.[id]?.dir || `${this.configDir}/plugins/${id}`;
  }

  // The agreed shared values of a plugin and its merged data.json. On a maintainer's device this device's changes since
  // the last agreed state win and are written to the shared file; elsewhere the shared file wins.
  async settingsFor(id) {
    const entry = policy.policyOf(this.sync, id);
    const sharedPath = `${policy.SHARED_PLUGINS}/${id}.json`, localPath = `${this.pluginDir(id)}/data.json`;
    const shared = await readJson(this.adapter, sharedPath), local = await readJson(this.adapter, localPath);
    if (shared === undefined) return { error: t("{path} is not valid JSON; the shared settings of {plugin} are not applied.", { path: sharedPath, plugin: id }) };
    if (local === undefined) return { error: t("This device's settings file of {plugin} is not valid JSON; it was left as it is.", { plugin: id }) };
    const localView = policy.project(local, entry), remoteView = shared ? policy.project(shared, entry) : null;
    let agreed = remoteView, sharedNext = null, removed = [];
    if (this.role === "maintainer" && entry.policy !== "local") {
      const chosen = remoteView ? policy.threeWay(this.state.base[id], localView, remoteView, true) : localView;
      ({ value: agreed, removed } = policy.scrub(chosen));
      if (Object.keys(agreed).length && !policy.same(agreed, remoteView)) {
        // Keys of the shared file outside the policy (defaults for devices without Orbit Sync) stay as they are.
        const kept = Object.fromEntries(Object.entries(shared || {}).filter(([key]) => !(key in (remoteView || {}))));
        sharedNext = { ...kept, ...agreed };
      }
    }
    const merged = agreed || Object.keys(entry.defaults || {}).length ? policy.merge(local, agreed || {}, entry) : local;
    return { entry, sharedPath, localPath, local, localView, agreed, sharedNext, merged, removed };
  }

  // Applies one plugin's shared settings. A running plugin without onExternalSettingsChange gets them at its next idle
  // reload, written while it is unloaded, so its in-memory settings never overwrite the merge.
  async applySettings(id, { reverted = false } = {}) {
    const entry = policy.policyOf(this.sync, id);
    if (entry.policy === "local" && !Object.keys(entry.defaults || {}).length) return;
    const result = await this.settingsFor(id);
    if (result.error) { this.problems.set(`settings-${id}`, result.error); return; }
    this.problems.delete(`settings-${id}`);
    if (result.removed.length) this.problems.set(`unsafe-${id}`, t("Not shared from {plugin}: {keys} look like a device path or a secret.", { plugin: id, keys: result.removed.join(", ") }));
    else this.problems.delete(`unsafe-${id}`);
    if (result.sharedNext) await this.writeJson(result.sharedPath, result.sharedNext);
    const base = this.state.base[id];
    if (result.agreed) this.state.base[id] = result.agreed;
    if (!result.merged || policy.same(result.merged, result.local || {})) return;
    const drifted = this.role === "member" && base && !policy.same(result.localView, base) && !policy.same(result.localView, result.agreed);
    const plugin = this.app.plugins?.plugins?.[id];
    if (plugin && typeof plugin.onExternalSettingsChange !== "function") this.reloads.set(id, { settings: true });
    else { this.lastApply = Date.now(); await this.writeJson(result.localPath, result.merged); }
    if (drifted && !reverted) this.undoNotice();
  }

  async onBuildChanged(id) {
    const plugins = this.app.plugins;
    if (typeof plugins?.loadManifests === "function") await plugins.loadManifests();
    if (plugins?.plugins?.[id]) this.reloads.set(id, { settings: this.reloads.get(id)?.settings || false });
    else if (Array.isArray(this.sharedList) && this.sharedList.includes(id)) await this.applyCommunity();
  }

  // ---- Raw file events: maintainer capture and member drift of plugin settings ----

  onRaw(path) {
    if (!this.running || !this.sync || this.role === "unknown" || typeof path !== "string") return;
    const prefix = `${this.configDir}/plugins/`;
    if (!path.startsWith(prefix) || !path.endsWith("/data.json")) return;
    const dir = path.slice(0, -"/data.json".length);
    const id = Object.values(this.app.plugins?.manifests || {}).find(manifest => manifest.dir === dir)?.id || dir.slice(prefix.length);
    if (policy.policyOf(this.sync, id).policy === "local") return;
    window.clearTimeout(this.captureTimers.get(id));
    this.captureTimers.set(id, window.setTimeout(() => {
      this.captureTimers.delete(id);
      void this.serial(async () => { await this.applySettings(id); this.scheduleReloads(); await this.saveState(); });
    }, CAPTURE_MS));
  }

  // ---- Reloads at idle moments ----

  idle() {
    if (Date.now() - this.lastKey < IDLE_MS) return false;
    if (document.querySelector(".modal-container, .menu, .suggestion-container")) return false;
    const active = document.activeElement;
    if (active && active !== document.body) {
      if (active.matches?.("input, textarea, select")) return false;
      // A paused note editor is safe to reload around; an editor inside a plugin view (task details, comment composer)
      // is not.
      if (active.isContentEditable && active.closest?.(".workspace-leaf-content")?.getAttribute("data-type") !== "markdown") return false;
    }
    // Never in the middle of a sync cycle.
    const engine = typeof this.plugin.api?.status === "function" ? this.plugin.api.status() : null;
    return !(engine && (engine.state === "syncing" || engine.syncing === true || engine.busy === true));
  }

  scheduleReloads() {
    if (!this.running || !this.reloads.size || this.reloadTimer) return;
    this.reloadTimer = this.later(() => { this.reloadTimer = null; void this.runReloads(); }, RETRY_MS);
  }

  async runReloads() {
    if (!this.running || !this.reloads.size) return;
    if (!this.idle()) { this.scheduleReloads(); return; }
    const [id] = [...this.reloads.keys()].sort((a, b) => this.rank(a) - this.rank(b));
    if (id === this.selfId) { this.reloadSelf(); return; }
    const job = this.reloads.get(id);
    this.reloads.delete(id);
    await this.serial(async () => {
      try {
        this.lastApply = Date.now();
        const result = await reloadPlugin(this.app, id, job.settings ? () => this.writeMergedSettings(id) : null);
        if (result.error) throw new Error(result.error);
        this.problems.delete(`reload-${id}`);
      } catch (error) {
        this.problems.set(`reload-${id}`, t("Could not reload {plugin}: {error}", { plugin: id, error: messageOf(error) }));
      }
    });
    this.scheduleReloads();
  }
  rank(id) {
    if (id === this.selfId) return 1000;
    const index = RELOAD_FIRST.indexOf(id);
    return index >= 0 ? index : 100;
  }

  // Runs between unload and load of a reload: the plugin cannot overwrite the file meanwhile.
  async writeMergedSettings(id) {
    const result = await this.settingsFor(id);
    if (result.error || !result.merged || policy.same(result.merged, result.local || {})) return;
    await this.writeJson(result.localPath, result.merged);
  }

  // Orbit Sync reloads itself last, from a timer that holds only `app`: this instance is unloaded on the way.
  reloadSelf() {
    const app = this.app, id = this.selfId;
    this.reloads.delete(id);
    void this.saveState().finally(() => {
      window.setTimeout(async () => {
        try {
          await app.plugins.disablePlugin(id);
          if (typeof app.plugins.loadManifests === "function") await app.plugins.loadManifests();
          await app.plugins.enablePlugin(id);
        } catch (error) { console.error("Orbit Sync: reload", error); }
      }, 50);
    });
  }

  // ---- Identity-based startup ----

  async startup() {
    if (this.startupDone || !this.running || !this.sync?.startup?.length) return;
    this.startupDone = true;
    const values = {};
    if (this.login) {
      values.login = this.login;
      const members = this.app.plugins?.plugins?.["orbit-identity"]?.api?.getMembers?.();
      const label = Array.isArray(members) ? members.find(member => member.id === this.login)?.label : null;
      if (label) values.alias = label;
    }
    // Plugins that load after this one register their views a moment later.
    this.later(() => { if (this.running) void runStartup(this.app, policy.resolveStartup(this.sync?.startup || [], values)); }, 1500);
  }

  // ---- State and status ----

  async loadState() {
    const value = await readJson(this.adapter, this.stateFile);
    return value && value.schema === 1 ? { schema: 1, base: value.base || {}, reported: value.reported || {} } : { schema: 1, base: {}, reported: {} };
  }
  async saveState() {
    try { await this.writeJson(this.stateFile, this.state); } catch (error) { console.error("Orbit Sync: state", error); }
  }
  // Writes only when the content differs, so Git and Obsidian see no change for an identical apply. Files in the
  // configuration folder are written like Obsidian writes them (no final newline), shared files like the repository's.
  async writeJson(path, value) {
    const text = policy.formatJson(value, !path.startsWith(`${this.configDir}/`));
    try { if (await this.adapter.exists(path) && await this.adapter.read(path) === text) return; } catch { /* Write below. */ }
    const folder = path.split("/").slice(0, -1).join("/");
    if (folder && !(await this.adapter.exists(folder))) await this.adapter.mkdir(folder);
    await this.adapter.write(path, text);
  }

  status() {
    const problems = [...this.problems.values()], pending = [...this.pending.values()];
    if (this.reloads.size) pending.push(t("Reloading {plugins} when you pause.", { plugins: [...this.reloads.keys()].join(", ") }));
    if (!this.running) return { state: "off", message: t("Team settings are not running."), problems, pending };
    if (this.syncError?.error === "missing") return { state: "off", message: t("This vault shares no Obsidian settings ({path} is missing).", { path: policy.SYNC_FILE }), problems, pending };
    if (this.syncError?.error === "newer") return { state: "update-needed", message: t("Update Orbit Sync to read the team settings (format {schema}).", { schema: this.syncError.schema }), problems, pending };
    if (this.syncError) return { state: "problem", message: problems[0] || t("The team settings cannot be read."), problems, pending };
    const message = this.role === "maintainer" ? t("You maintain the team settings: changes on this device are shared.")
      : this.role === "member" ? t("This device follows the team settings managed by {maintainers}.", { maintainers: this.maintainersLabel() })
        : t("Waiting for Orbit Identity before applying team settings.");
    return { state: problems.length ? "problem" : pending.length ? "pending" : "ok", message, problems, pending };
  }

  renderSettings(containerEl) {
    const section = containerEl.createDiv({ cls: "orbit-sync-config" });
    const render = () => {
      section.empty();
      new Setting(section).setName(t("Team settings")).setHeading();
      const status = this.status();
      new Setting(section).setName(status.message)
        .setDesc(t("Obsidian settings, themes, snippets, enabled plugins and plugin builds come from Git. Identity, device bindings and personal notification choices stay on this device."));
      for (const text of [...status.problems, ...status.pending]) section.createEl("p", { text, cls: "setting-item-description orbit-sync-config-note" });
      if (!this.sync) return;
      new Setting(section).setName(t("Apply team settings now")).setDesc(t("Applies the shared settings again without restarting Obsidian."))
        .addButton(button => button.setButtonText(t("Apply")).onClick(async () => {
          button.setDisabled(true);
          try { await this.serial(() => this.applyAll({ startup: false })); } finally { render(); }
        }));
      if (this.role !== "maintainer") return;
      new Setting(section).setName(t("Share this device's plugin settings now")).setDesc(t("Writes the shared part of each plugin's settings to {path}.", { path: policy.SHARED_PLUGINS }))
        .addButton(button => button.setButtonText(t("Share")).onClick(async () => {
          button.setDisabled(true);
          try { await this.serial(async () => { for (const id of Object.keys(this.sync.plugins)) await this.applySettings(id); await this.saveState(); }); } finally { render(); }
        }));
    };
    render();
  }
}

module.exports = { ConfigSync };
