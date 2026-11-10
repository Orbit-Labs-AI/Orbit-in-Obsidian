"use strict";
const { Plugin, PluginSettingTab, Setting, Modal, MarkdownView, Platform, Notice, setIcon } = require("obsidian");
const { t, language, configureI18n } = require("../../orbit-collab-core/i18n");
const { createGit } = require("./git");
const { SyncEngine, loginOf } = require("./engine");
const { EditingTracker, PresenceBoard, parseLog, LOG_ARGS } = require("./presence");
const { trailerBlock } = require("../../orbit-collab-core/editing");
const { renderConflictCard } = require("./conflict-card");
const { LayoutSync } = require("./layout-sync");
const { ConflictStore, ConflictModal } = require("./conflicts");
const { takeOver, restoreObsidianGit, restoreValues, fileStore } = require("./takeover");
const configSyncModule = require("./config-sync");
const ConfigSync = configSyncModule.ConfigSync || configSyncModule;

const { place, storePath, followLayout } = require("../../orbit-collab-core/store-layout");
const { reloadAccountStates } = require("../../orbit-collab-core/account-state");
const { rootNames, spellAs } = require("../../orbit-collab-core/vault-paths");
const { createLogger } = require("../../orbit-collab-core/diagnostics");
const { protectText } = require("./protection");
// Conflict records go to the active store layout's conflicts folder; the resolver lists both while legacy ones remain.
const CONFLICT_FOLDERS = () => [storePath(1, "conflicts"), storePath(2, "conflicts")], HOUR = 3600000;
// The store root may be spelled collaboration/ or Collaboration/ (vault-paths.js): compared without regard to case.
const inConflicts = path => CONFLICT_FOLDERS().some(folder => String(path).toLowerCase().startsWith(`${folder.toLowerCase()}/`));
// The person counts as active this long after their last key, pointer or wheel input while the window has focus.
const ACTIVE_MS = 2 * 60000;
// Raw file events that never lead to a commit: Git's own folder, Obsidian's view state and plugin data (always held).
const quietRaw = (path, configDir) => path === ".git" || path.startsWith(".git/") || path.startsWith(`${configDir}/workspace`)
  || (path.startsWith(`${configDir}/plugins/`) && /\/(?:data|device|config-state)\.json$/.test(path));
const tx = (key, values) => protectText(t, language, key, values);
const DEFAULTS = { enabled: true, gitBinary: "", fetchSeconds: 10, letObsidianGit: false, obsidianGit: null, branch: "" };
const STATE = {
  idle: ["refresh-cw", "Sync starting"], syncing: ["refresh-cw", "Syncing…"], synced: ["check", "Synced {time}"], offline: ["wifi-off", "Offline"],
  paused: ["pause", "Sync paused"], auth: ["key-round", "Sign in to GitHub again"], unavailable: ["circle-slash", "Git unavailable"],
  blocked: ["octagon-alert", "Sync stopped"], error: ["triangle-alert", "Sync failed"], waiting: ["hourglass", "Waiting for Git"], off: ["circle-off", "Sync off"],
  busy: ["hourglass", "Pausing…"], unsupported: ["circle-slash", "Update Git"],
};
// Set by the settings sync around a planned reload of Orbit Sync: the unload is not the user turning Orbit Sync off.
const RELOADING = Symbol.for("orbit-sync.reloading");
const clock = at => { try { return new Date(at).toLocaleTimeString(language(), { hour: "2-digit", minute: "2-digit" }); } catch { return new Date(at).toTimeString().slice(0, 5); } };

function node(parent, tag, text, className = "") {
  const element = parent.ownerDocument.createElement(tag); if (className) element.className = className;
  if (text !== undefined) element.textContent = text; parent.appendChild(element); return element;
}
function button(parent, label, onClick, className = "") {
  const element = node(parent, "button", label, `orbit-ui-btn ${className}`.trim()); element.type = "button";
  element.addEventListener("click", event => { event.stopPropagation(); onClick(event); }); return element;
}

// Status details, calm and short: one headline with the state, one line of facts, the open conflicts as compact cards,
// then only the sections that have something to say (files not synced, copies, team settings, the last error).
class SyncPanel extends Modal {
  constructor(plugin) { super(plugin.app); this.plugin = plugin; }
  onOpen() {
    this.modalEl.classList.add("orbit-ui-modal", "orbit-sync-panel");
    this.render();
    this.off = this.app.workspace.on("orbit-sync:changed", () => { if (!this.contentEl.contains(this.contentEl.ownerDocument.activeElement)) this.render(); });
  }
  onClose() { if (this.off) this.app.workspace.offref(this.off); this.contentEl.replaceChildren(); }
  render() {
    const plugin = this.plugin, info = plugin.statusInfo(), root = this.contentEl;
    root.replaceChildren();
    const hero = node(root, "header", undefined, "orbit-sync-panel-head");
    const icon = node(hero, "span", undefined, "orbit-sync-panel-icon"); icon.setAttribute("aria-hidden", "true");
    try { setIcon(icon, (STATE[info.state] || STATE.idle)[0]); } catch { /* Decoration. */ }
    const titles = node(hero, "div", undefined, "orbit-sync-panel-titles");
    const title = node(titles, "h2", plugin.statusText(info), "orbit-sync-panel-title");
    title.id = "orbit-sync-panel-title"; this.modalEl.removeAttribute("aria-label"); this.modalEl.setAttribute("aria-labelledby", title.id);
    hero.dataset.state = info.state;
    const facts = node(titles, "div", undefined, "orbit-ui-meta orbit-sync-panel-facts");
    if (info.branch) node(facts, "span", info.upstream ? `${info.branch} → ${info.upstream}` : info.branch);
    node(facts, "span", info.at ? t("Last synced {time}", { time: new Date(info.at).toLocaleString(language(), { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) }) : t("Not yet"));
    if (info.ahead) node(facts, "span", t("{count} commits to push", { count: info.ahead }));
    if (info.paused) node(facts, "span", info.paused.until ? t("Paused until {time}", { time: new Date(info.paused.until).toLocaleString(language()) }) : t("Resumed by hand"));
    this.errorEl = root.ownerDocument.createElement("p"); this.errorEl.className = "orbit-sync-error"; this.errorEl.setAttribute("role", "alert");
    const act = action => async () => { this.errorEl.textContent = ""; try { await action(); } catch (error) { this.errorEl.textContent = t(error?.message || "Sync failed"); } };
    const section = (label, count) => {
      const box = node(root, "section", undefined, "orbit-sync-panel-section");
      const head = node(box, "h3", label, "orbit-sync-panel-section-title");
      if (count) node(head, "span", String(count), "orbit-ui-count");
      return box;
    };
    const conflicts = plugin.store.list();
    if (conflicts.length) {
      const box = section(t("Conflicts to resolve"), conflicts.length), list = node(box, "div", undefined, "orbit-sync-panel-cards");
      for (const record of conflicts) plugin.renderConflictInto(list, record, { compact: true, onOpen: async () => { this.close(); await plugin.openConflict(record.id); } });
    }
    if (info.skipped.length) {
      const box = section(t("Not synced"), info.skipped.length), list = node(box, "ul", undefined, "orbit-sync-list");
      for (const item of info.skipped.slice(0, 50)) { const row = node(list, "li"); node(row, "span", item.path, "orbit-sync-list-path"); node(row, "span", tx(item.reason), "orbit-sync-list-reason"); }
      if (info.skipped.length > 50) node(box, "p", t("and {count} more", { count: info.skipped.length - 50 }), "orbit-ui-meta");
    }
    if (info.kept?.count) {
      const box = section(tx("Kept aside (managed by the maintainers)"), info.kept.count), list = node(box, "ul", undefined, "orbit-sync-list");
      for (const path of info.kept.paths || []) node(node(list, "li"), "span", path, "orbit-sync-list-path");
      node(box, "p", tx("Saved in {folder}", { folder: info.kept.folder }), "orbit-ui-meta");
    }
    if (info.setAside?.length) {
      const box = section(t("Set aside as copies"), info.setAside.length), list = node(box, "ul", undefined, "orbit-sync-list");
      for (const item of info.setAside) { const row = node(list, "li"); node(row, "span", item.copy.split("/").pop(), "orbit-sync-list-path"); node(row, "span", item.path, "orbit-sync-list-reason"); }
    }
    if (plugin.layoutSync?.pendingTeam) {
      const line = node(root, "div", undefined, "orbit-sync-panel-notice");
      node(line, "span", plugin.layoutSync.blocked ? t(plugin.layoutSync.blocked) : t("Team layout updated · applies at the next start"), "orbit-ui-meta");
      button(line, t("Apply now"), act(() => plugin.layoutSync.applyTeamNow()), "mod-small mod-quiet");
    }
    const config = info.config;
    if (config && (config.problems?.length || config.pending?.length)) {
      const box = section(t("Team settings"));
      if (config.message) node(box, "p", t(config.message), "orbit-ui-meta");
      const list = node(box, "ul", undefined, "orbit-sync-list");
      for (const item of [...(config.problems || []), ...(config.pending || [])]) node(list, "li", typeof item === "string" ? t(item) : t(item?.message || String(item)));
    }
    if (info.detail) {
      const details = node(root, "details", undefined, "orbit-sync-panel-detail");
      node(details, "summary", t("Last error"));
      node(details, "pre", info.detail.slice(0, 1200), "orbit-sync-error-text");
    }
    this.errorEl.textContent = ""; root.appendChild(this.errorEl);
    const footer = node(root, "div", undefined, "orbit-ui-modal-footer");
    node(footer, "span", undefined, "orbit-ui-spacer");
    if (info.staleLock) button(footer, t("Remove stale lock"), act(() => plugin.engine?.removeStaleLock()), "mod-warning");
    if (info.paused) button(footer, t("Resume"), act(() => plugin.resume()));
    else button(footer, t("Pause 1 hour"), act(() => plugin.pause(HOUR)), "mod-quiet");
    const now = button(footer, t("Sync now"), act(() => plugin.syncNow()), "mod-primary");
    now.disabled = ["syncing", "busy", "off", "unsupported"].includes(info.state);
  }
}

class SyncSettings extends PluginSettingTab {
  constructor(app, plugin) { super(app, plugin); this.plugin = plugin; }
  hide() { clearTimeout(this.fetchTimer); clearTimeout(this.gitTimer); clearTimeout(this.branchTimer); this.fetchTimer = this.gitTimer = this.branchTimer = null; }
  display() {
    const container = this.containerEl, plugin = this.plugin, local = plugin.local;
    container.replaceChildren(); container.classList.add("orbit-sync-settings");
    const save = patch => void plugin.run(async () => { if (!plugin.active) return; await plugin.updateLocal(patch); this.display(); });
    new Setting(container).setName(t("Git sync")).setHeading();
    new Setting(container).setName(t("Sync this vault with Git")).setDesc(t("Commits your changes, pulls and pushes every few seconds, and merges edits made at the same time. Turn off to stop all automatic Git work on this device."))
      .addToggle(control => control.setValue(local.enabled).onChange(value => save({ enabled: value })));
    new Setting(container).setName(t("Status")).setDesc(plugin.statusText(plugin.statusInfo()))
      .addButton(control => control.setButtonText(t("Details")).onClick(() => plugin.openPanel()));
    new Setting(container).setName(t("Check for changes every (seconds)")).setDesc(t("Your own edits sync three seconds after you stop typing, whatever this says."))
      .addSlider(slider => slider.setLimits(5, 120, 5).setValue(local.fetchSeconds).setDynamicTooltip().onChange(value => { clearTimeout(this.fetchTimer); this.fetchTimer = setTimeout(() => save({ fetchSeconds: value }), 400); }));
    new Setting(container).setName(t("Git program")).setDesc(t("Leave empty to use git from the system path. On Windows, Git for Windows is found automatically."))
      .addText(control => control.setPlaceholder("git").setValue(local.gitBinary).onChange(value => { clearTimeout(this.gitTimer); this.gitTimer = setTimeout(() => save({ gitBinary: value.trim() }), 800); }));
    new Setting(container).setName(t("Synced branch")).setDesc(t("Orbit Sync syncs only this branch on this device and stops while another branch is checked out. Set at the first sync; empty means the branch checked out then."))
      .addText(control => control.setPlaceholder("collab").setValue(local.branch || "").onChange(value => { clearTimeout(this.branchTimer); this.branchTimer = setTimeout(() => save({ branch: value.trim() }), 800); }));
    new Setting(container).setName(t("Let Obsidian Git sync this device")).setDesc(t("Off: Orbit Sync turns Obsidian Git's automatic commit, pull and push off on this device and keeps its views. On: Obsidian Git's previous timers come back and Orbit Sync stops."))
      .addToggle(control => control.setValue(local.letObsidianGit).onChange(value => save({ letObsidianGit: value })));
    try { plugin.configSync?.renderSettings?.(container); } catch (error) { node(container, "p", t(error?.message || "Team settings are unavailable."), "orbit-sync-error"); }
  }
}

module.exports = class OrbitSyncPlugin extends Plugin {
  async onload() {
    this.active = true; this.lastError = "";
    // One JSONL diagnostics sink per app (orbit-collab-core/diagnostics.js): errors, slow phases, refusals, summaries.
    this.log = createLogger(this.app, { plugin: "orbit-sync", build: this.manifest?.version || "" });
    configureI18n(() => this.app.plugins?.plugins?.["orbit-identity"]?.settings?.language || "zh-CN");
    this.local = { ...DEFAULTS, ...(await this.readLocal()) };
    // The engine reads the layout at every merge; the conflict list follows a switch.
    await followLayout(this, async () => { this.queueConflicts(0); await reloadAccountStates(); });
    this.store = new ConflictStore(this);
    try { this.configSync = new ConfigSync(this); } catch (error) { this.configSync = null; this.lastError = error?.message || String(error); }
    this.statusEl = this.addStatusBarItem();
    this.statusEl.classList.add("orbit-sync-status", "mod-clickable");
    this.statusEl.setAttribute("role", "button"); this.statusEl.setAttribute("tabindex", "0"); this.statusEl.setAttribute("data-tooltip-position", "top");
    this.statusIcon = node(this.statusEl, "span", undefined, "orbit-sync-status-icon"); this.statusIcon.setAttribute("aria-hidden", "true");
    this.statusLabel = node(this.statusEl, "span", "", "orbit-sync-status-text");
    this.presenceEl = node(this.statusEl, "span", "", "orbit-sync-status-presence"); this.presenceEl.hidden = true;
    this.tracker = new EditingTracker(); this.presence = new PresenceBoard();
    this.layoutSync = new LayoutSync(this);
    this.registerEditing();
    this.registerDomEvent(this.statusEl, "click", () => this.openPanel());
    this.registerDomEvent(this.statusEl, "keydown", event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); this.openPanel(); } });
    this.addSettingTab(new SyncSettings(this.app, this));
    this.addCommand({ id: "sync-now", name: t("Sync now"), callback: () => { void this.run(() => this.syncNow()); } });
    this.addCommand({ id: "pause-sync", name: t("Pause sync"), callback: () => { void this.run(() => this.pause(0)); } });
    this.addCommand({ id: "resume-sync", name: t("Resume sync"), callback: () => { void this.run(() => this.resume()); } });
    this.addCommand({ id: "open-status", name: t("Show sync status"), callback: () => this.openPanel() });
    this.addCommand({ id: "apply-team-layout", name: t("Apply team layout"), callback: () => {
      void this.layoutSync.applyTeamNow().then(() => { new Notice(t("Team layout applied.")); }, error => { new Notice(t(error?.message || "Sync failed"), 8000); });
    } });
    this.api = Object.freeze({ version: 1, status: () => this.statusInfo(), syncNow: () => this.syncNow(), pause: ms => this.pause(ms), resume: () => this.resume(),
      conflicts: () => this.store.list().map(record => this.store.summary(record)), openConflict: id => this.openConflict(id),
      resolveConflict: (id, choice) => this.resolveConflict(id, choice), request: input => this.request(input),
      // Members editing `path` now (from other devices' session trailers): [{ login, section, at }].
      presence: path => this.presence.list(String(path || ""), Date.now()),
      // The shared conflict card for Notify and others; returns the card element, or null when the record is unknown.
      renderConflict: (container, id, options = {}) => { const record = this.store.get(id); return record && container ? this.renderConflictInto(container, record, options) : null; },
      // Whether a plugin's settings are managed by the team and may be changed on this device.
      teamSettings: id => (this.configSync?.teamSettings ? this.configSync.teamSettings(String(id || "")) : { managed: false, editable: true, maintainers: [], local: [] }) });
    const touch = file => { if (typeof file?.path === "string" && inConflicts(file.path)) this.queueConflicts(); this.engine?.touch(); };
    for (const name of ["modify", "create", "delete"]) this.registerEvent(this.app.vault.on(name, touch));
    this.registerEvent(this.app.vault.on("rename", (file, old) => { if (inConflicts(old)) this.queueConflicts(); touch(file); }));
    // Files Obsidian reports only as raw events (hidden folders, the configuration folder) make the next cycle look.
    this.registerEvent(this.app.vault.on("raw", path => { if (typeof path === "string" && !quietRaw(path, this.app.vault.configDir || ".obsidian")) this.engine?.markDirty(); }));
    const focused = () => { if (this.engine && !this.engine.stopped && Date.now() - (this.engine.status().at || 0) > 5000) void this.engine.sync("focus"); };
    this.registerDomEvent(window, "focus", focused);
    this.registerDomEvent(document, "visibilitychange", () => { if (document.visibilityState === "visible") { focused(); this.renderPresence(); } });
    // Input after an idle spell brings the fetch interval back to normal at once.
    this.lastInput = Date.now();
    const input = () => { const idle = Date.now() - this.lastInput > ACTIVE_MS; this.lastInput = Date.now(); if (idle) this.engine?.wake("input"); };
    for (const name of ["keydown", "pointerdown", "wheel"]) this.registerDomEvent(document, name, input, { capture: true, passive: true });
    this.render();
    this.app.workspace.onLayoutReady(() => { void this.run(() => this.boot()); });
  }
  onunload() {
    this.active = false; clearTimeout(this.conflictTimer);
    globalThis.document?.body?.classList?.remove?.("orbit-sync-active");
    // A running cycle finishes under the vault lock; the next instance's cycles wait for it there.
    this.engine?.stop();
    void this.log?.dispose?.().catch(() => {});
    try { this.configSync?.stop(); } catch { /* Stopping is best effort. */ }
    this.api = undefined;
    try { this.layoutSync?.stop(); } catch { /* Best effort. */ }
    for (const view of this.markdownViews()) view.containerEl?.querySelector?.(".orbit-sync-presence")?.remove();
    // Turned off or uninstalled (not a planned reload, not Obsidian quitting): Obsidian Git gets its timers back, so the
    // device never silently stops syncing. The saved values are copied now: uninstalling deletes device.json right after
    // this unload. The check runs from a timer that holds only `app` and this copy.
    const app = this.app, id = this.manifest.id, dir = this.manifest.dir, plugin = this, saved = this.local?.obsidianGit ? { ...this.local.obsidianGit } : null;
    // Turned off for good (the same check): the team's appearance file returns, so Obsidian Git or another tool never
    // commits a member's own appearance as the team's. A reload or Obsidian quitting keeps it.
    const config = this.configSync;
    if (config && !globalThis[RELOADING]) window.setTimeout(() => {
      if (globalThis[RELOADING] || app.plugins?.plugins?.[id] || (!plugin._userDisabled && app.plugins?.enabledPlugins?.has(id))) return;
      void Promise.resolve(config.suspendAppearance?.()).catch(() => {});
      // Its managed pre-commit hook must not outlive it.
      void Promise.resolve(config.removeHook?.()).catch(() => {});
    }, 1000);
    if (saved && !globalThis[RELOADING]) window.setTimeout(() => {
      if (globalThis[RELOADING] || app.plugins?.plugins?.[id] || (!plugin._userDisabled && app.plugins?.enabledPlugins?.has(id))) return;
      void (async () => {
        await restoreValues(app, saved);
        // Disabled, not uninstalled: device.json is still there and must not claim a takeover any more.
        if (await app.vault.adapter.exists(`${dir}/manifest.json`)) { const store = fileStore(app), local = await store.read(); local.obsidianGit = null; await store.write(local); }
      })().catch(error => console.error("Orbit Sync: restoring Obsidian Git", error));
    }, 1000);
  }

  // Device-local settings live next to the plugin, outside data.json (which belongs to the settings sync) and outside Git.
  localPath() { return `${this.manifest.dir}/device.json`; }
  async readLocal() { try { return JSON.parse(await this.app.vault.adapter.read(this.localPath())); } catch { return {}; } }
  async writeLocal() { await this.app.vault.adapter.write(this.localPath(), JSON.stringify(this.local, null, 2) + "\n"); }
  async updateLocal(patch) {
    const before = { ...this.local };
    Object.assign(this.local, patch); await this.writeLocal();
    if ((patch.letObsidianGit === true && !before.letObsidianGit) || (patch.enabled === false && before.enabled)) { await this.stopEngine(); await this.releaseObsidianGit(); }
    else if ("gitBinary" in patch || "fetchSeconds" in patch || "branch" in patch || patch.enabled === true || patch.letObsidianGit === false) { await this.stopEngine(); await this.boot(); }
    this.render();
  }
  // Spelled as the vault spells the store root on disk (collaboration/ or Collaboration/).
  conflictFolder() { return spellAs(place("conflicts"), rootNames(this.app)); }
  conflictFolders() { const names = rootNames(this.app); return CONFLICT_FOLDERS().map(folder => spellAs(folder, names)); }
  identity() { const api = this.app.plugins?.plugins?.["orbit-identity"]?.api; return api?.version === 1 ? api : null; }
  async run(action) {
    try { return await action(); }
    catch (error) { this.lastError = error?.message || String(error); this.render(); return undefined; }
  }

  // Every await is followed by an `active` check: an unload during boot must not leave an engine that nobody stops.
  async boot() {
    if (!this.active) return;
    await this.store.load();
    const root = this.app.vault.adapter?.getBasePath?.();
    if (!this.active) return;
    if (!Platform.isDesktopApp || !root) { this.engine = null; this.render(); await this.startConfig(); return; }
    const binary = await this.findGit(root);
    if (!this.active) return;
    const engine = this.engine = this.createEngine(root, binary);
    if (!this.local.enabled || this.local.letObsidianGit) { this.render(); await this.startConfig(); return; }
    let git = null;
    try { git = await engine.checkGit(); } catch { /* Git missing: the first cycle reports it. */ }
    if (!this.active) return;
    if (git && !git.supported) {
      // Too old for merges outside the working tree: Obsidian Git keeps (or gets back) this device.
      engine.set({ state: "unsupported", message: "Update Git to 2.38 or newer to use Orbit Sync", detail: `git ${git.version}` });
      await this.releaseObsidianGit();
      await this.startConfig(); return;
    }
    await engine.start();
    if (!this.active || this.engine !== engine) { engine.stop(); return; }
    await this.startConfig();
  }
  async startConfig() {
    if (!this.configSync || this.configStarted) return;
    this.configStarted = true;
    try { this.layoutSync?.start(); } catch { /* The layout stays as it is. */ }
    try { await this.configSync.start(); } catch (error) { this.lastError = error?.message || String(error); this.render(); }
  }
  // Stops the timers and waits for a cycle in progress, so a new engine never starts beside a running one.
  async stopEngine() {
    const engine = this.engine;
    if (!engine) return;
    engine.stop(); this.markActive();
    try { await engine.running; } catch { /* The cycle reported its own error. */ }
  }
  // Git from the setting, then the system path, then the usual install places (Obsidian started from the Dock or the Start
  // menu gets a short PATH).
  async findGit(root) {
    const { execFile } = require("node:child_process");
    const candidates = [this.local.gitBinary, "git", ...(Platform.isWin ? ["C:\\Program Files\\Git\\cmd\\git.exe", "C:\\Program Files (x86)\\Git\\cmd\\git.exe"] : ["/opt/homebrew/bin/git", "/usr/local/bin/git", "/usr/bin/git"])].filter(Boolean);
    for (const binary of candidates) {
      const ok = await new Promise(resolve => { try { execFile(binary, ["--version"], { cwd: root, timeout: 10000, windowsHide: true }, error => resolve(!error)); } catch { resolve(false); } });
      if (ok) return binary;
    }
    return candidates[0] || "git";
  }
  createEngine(root, binary) {
    const { execFile } = require("node:child_process"), fs = require("node:fs").promises;
    // Every Git process is counted for the diagnostics summary (git processes per minute).
    let engine = null;
    const counted = (...args) => { engine?.countGit(); return execFile(...args); };
    const git = createGit({ execFile: counted, cwd: root, binary, env: process.env });
    engine = new SyncEngine({ git, fs, root, settings: { fetchMs: Math.max(5, Number(this.local.fetchSeconds) || 10) * 1000, conflictFolder: () => place("conflicts"), branch: this.local.branch || "", log: this.log },
      hooks: {
        // Focused, visible and used in the last two minutes: the normal fetch interval; otherwise the idle one.
        active: () => document.visibilityState === "visible" && document.hasFocus() && Date.now() - (this.lastInput || 0) < ACTIVE_MS,
        protection: () => this.configSync?.protection?.() || null,
        onProtected: report => this.onProtected(report),
        privateFolder: () => this.configSync?.privateFolder?.() || "",
        openPaths: () => this.openPaths(),
        onPrivateSorted: report => this.onPrivateSorted(report),
        onStatus: status => { this.render(); this.claim(status); },
        saveEditors: () => this.saveEditors(),
        afterIntegrate: input => this.afterIntegrate(input),
        filterCommit: paths => (this.configSync?.filterCommit ? this.configSync.filterCommit(paths) : { stage: paths, revert: [] }),
        afterRevert: paths => this.configSync?.afterRevert?.(paths),
        keepsLocal: path => this.configSync?.keepsLocal?.(path) || false,
        members: () => this.identity()?.getMembers?.() || [],
        onConflicts: () => this.queueConflicts(0),
        commitTrailer: staged => trailerBlock(this.tracker.sessionsFor(staged, Date.now())),
        afterCommit: staged => this.tracker.committed(staged),
        hot: () => this.presence.hot(this.app.workspace.getActiveFile?.()?.path || "", Date.now()),
      } });
    return engine;
  }
  // The files open in any tab, background tabs included (a deferred leaf has no file on its view, only in its view
  // state): the private sort leaves them where they are until a later run.
  openPaths() {
    const paths = new Set();
    const add = path => { if (typeof path === "string" && path) paths.add(path); };
    try {
      this.app.workspace.iterateAllLeaves(leaf => {
        add(leaf?.view?.file?.path);
        try { add(leaf?.getViewState?.()?.state?.file); } catch { /* A leaf without a view state. */ }
      });
    } catch { /* No workspace yet. */ }
    const active = this.app.workspace.getActiveFile?.()?.path;
    if (active) paths.add(active);
    return [...paths];
  }
  // One notice per private sort that moved or removed something, and one per session for credentials left in place.
  onPrivateSorted(report) {
    const folder = `${report.folder}/`;
    if (report.moved) new Notice(tx("Moved {count} files that Git ignores into {folder}; they keep their paths there.", { count: report.moved, folder }), 12000);
    else if (report.removed) new Notice(tx("Removed {count} folders that only system files kept.", { count: report.removed }), 8000);
    if (report.secrets && !this.secretsNoticed) {
      this.secretsNoticed = true;
      new Notice(tx("{count} credential files (.env, keys) that Git ignores stay where they are; move them out of the vault.", { count: report.secrets }), 15000);
    }
  }
  // One notice per refusal batch (and per new top-level entry); the status bar and the panel keep the state.
  onProtected(report) {
    const maintainers = this.configSync?.maintainersLabel?.() || "@yhyfhgs";
    if (report.restored.length || report.moved.length) new Notice(tx("These files are managed by the maintainers; your changes were saved to {folder}. To change them, contact {maintainers}.", { folder: `${report.folder}/`, maintainers }), 15000);
    if (report.topLevel.length) {
      const tops = [...new Set(report.topLevel.map(path => path.split("/")[0]))];
      new Notice(tx("New top-level files and folders are not synced ({paths}). Only the maintainers add them; contact {maintainers}.", { paths: tops.slice(0, 5).join(", "), maintainers }), 15000);
    }
    this.render();
  }

  // Editor safety: open editors are saved before the commit, so the cycle carries what was typed. Integration changes files
  // on disk only through a fast-forward to a finished merge; Obsidian 1.14 merges such a change into an editor that has
  // unsaved text and reloads a clean one (verified in an isolated host), so no editor text is replaced here.
  markdownViews() { return this.app.workspace.getLeavesOfType("markdown").map(leaf => leaf.view).filter(view => view instanceof MarkdownView && view.file && view.editor); }
  async saveEditors() { for (const view of this.markdownViews()) { try { await view.save(); } catch { /* A view that cannot save keeps its text; the next cycle retries. */ } } }
  async afterIntegrate({ changed, before, git }) {
    try { await this.readPresence(git, before); } catch { /* Presence is a hint; a failed read changes nothing. */ }
    try { await this.configSync?.afterIntegrate?.(changed); } catch (error) { this.lastError = error?.message || String(error); this.render(); }
  }
  // The commits a cycle brought in: who is editing which note (session trailers), and which notes others changed.
  async readPresence(git, before) {
    if (!git || !before) return;
    const text = await git.text([...LOG_ARGS, `${before}..HEAD`], { ok: [0, 128] });
    const members = this.identity()?.getMembers?.() || [], self = this.identity()?.getActor?.() || this.configSync?.login || "";
    if (this.presence.ingest(parseLog(text), { login: commit => loginOf(commit.email, commit.name, members), self, now: Date.now(), own: this.tracker.ownSessions() })) this.renderPresence();
  }

  // ---- Editing sessions (sender) and presence (receiver) ----

  // The heading the cursor is under ("" above the first heading and inside the front matter). With an editor it reads
  // the editor's own text: the metadata cache lags behind edits that shift lines (a property write such as Identity's
  // contributor update, or a merge above the cursor), and a stale heading position would end the session.
  sectionAt(file, line, editor = null) {
    let section = "";
    if (typeof editor?.getLine === "function" && typeof editor.lineCount === "function") {
      const last = Math.min(line, editor.lineCount() - 1);
      let from = 0, fence = "";
      if (String(editor.getLine(0) ?? "").replace(/^\uFEFF/, "") === "---") {
        for (let n = 1; n < editor.lineCount(); n++) if (editor.getLine(n) === "---") { from = n + 1; break; }
        if (!from || last < from) return "";
      }
      for (let n = from; n <= last; n++) {
        const text = editor.getLine(n), marker = /^ {0,3}(`{3,}|~{3,})/.exec(text)?.[1];
        if (marker) { if (!fence) fence = marker[0]; else if (marker[0] === fence) fence = ""; continue; }
        const heading = !fence && /^ {0,3}#{1,6}[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/.exec(text);
        if (heading) section = heading[1].trim();
      }
      return section;
    }
    for (const heading of this.app.metadataCache.getFileCache(file)?.headings || []) { if (heading.position.start.line <= line) section = heading.heading; else break; }
    return section;
  }
  registerEditing() {
    // editor-change also fires when a pulled or merged file reaches an open editor; only a change right after the
    // person's own input (typing, IME, paste, cut, drop, undo keys) counts as editing.
    this.lastTyping = 0;
    for (const name of ["beforeinput", "keydown", "paste", "cut", "drop", "compositionend"]) this.registerDomEvent(document, name, () => { this.lastTyping = Date.now(); }, { capture: true });
    this.registerEvent(this.app.workspace.on("editor-change", (editor, info) => {
      const file = info?.file;
      if (!file?.path || typeof editor?.getCursor !== "function" || Date.now() - this.lastTyping > 1500) return;
      try { this.tracker.edit(file.path, this.sectionAt(file, editor.getCursor().line, editor), Date.now()); } catch { /* Tracking is best effort. */ }
    }));
    // Leaving the section, closing the note and pausing end a session; the next edit there starts a new one.
    this.registerInterval(window.setInterval(() => {
      // Nothing is typed in a hidden window; sessions still end by time.
      if (document.visibilityState !== "visible" && !this.tracker.live.size) return;
      const now = Date.now(), view = this.app.workspace.getActiveViewOfType?.(MarkdownView);
      try { if (view?.file && view.editor) this.tracker.cursor(view.file.path, this.sectionAt(view.file, view.editor.getCursor().line, view.editor), now); } catch { /* Next tick. */ }
      this.tracker.expire(now);
    }, 1500));
    this.registerEvent(this.app.workspace.on("layout-change", () => { this.tracker.keepOpen(new Set(this.markdownViews().map(view => view.file.path)), Date.now()); this.renderPresence(); }));
    this.registerEvent(this.app.workspace.on("active-leaf-change", () => this.renderPresence()));
    this.registerEvent(this.app.vault.on("rename", (file, old) => { this.tracker.rename(old, file.path); this.presence.rename(old, file.path); }));
    // Presence pills age out; refreshed only while the window shows and someone is (or was just) editing.
    this.registerInterval(window.setInterval(() => { if (document.visibilityState === "visible" && (this.presence.size?.() !== 0 || this.pillsShown)) this.renderPresence(); }, 20000));
  }
  // A member's alias from Identity's roster (as every other Orbit person chip shows it), else the login.
  presenceName(login) { return this.identity()?.getMembers?.()?.find?.(member => member.id === login)?.label || login; }
  presenceText(list) {
    if (!list.length) return "";
    if (list.length > 1) return t("{count} people are editing", { count: list.length });
    const [item] = list, name = this.presenceName(item.login);
    if (item.self) return item.section ? t("You are editing “{section}” on another device", { section: item.section }) : t("You are editing this note on another device");
    return item.section ? t("@{name} is editing “{section}”", { name, section: item.section }) : t("@{name} is editing this note", { name });
  }
  // The status bar names who edits the note in front; every open note that someone edits shows a pill in its header.
  renderPresence() {
    if (!this.presenceEl) return;
    const now = Date.now(), active = this.app.workspace.getActiveFile?.()?.path || "";
    const text = this.presenceText(this.presence.list(active, now));
    this.presenceEl.hidden = !text; this.presenceEl.textContent = text;
    // No one edits anything and no pill is shown: nothing to walk.
    if (this.presence.size?.() === 0 && !this.pillsShown) return;
    let shown = false;
    for (const view of this.markdownViews()) {
      const header = view.containerEl?.querySelector?.(".view-header");
      if (!header) continue;
      const list = this.presence.list(view.file.path, now);
      let pill = header.querySelector(".orbit-sync-presence");
      if (!list.length) { pill?.remove(); continue; }
      shown = true;
      if (!pill) {
        pill = header.ownerDocument.createElement("span"); pill.className = "orbit-sync-presence";
        header.insertBefore(pill, header.querySelector(".view-actions"));
      }
      pill.replaceChildren();
      node(pill, "span", undefined, "orbit-sync-presence-dot");
      node(pill, "span", list.length > 1 ? t("{count} people are editing", { count: list.length }) : list[0].self ? t("Editing on your other device") : t("@{name} is editing", { name: this.presenceName(list[0].login) }), "orbit-sync-presence-text");
      // The tooltip adds the login wherever the alias differs from it.
      pill.setAttribute("aria-label", list.map(item => { const text = this.presenceText([item]); return !item.self && this.presenceName(item.login) !== item.login ? `${text} (@${item.login})` : text; }).join("\n"));
      pill.setAttribute("data-tooltip-position", "bottom");
    }
    this.pillsShown = shown;
  }

  // The shared conflict card wired to this plugin (resolve, open the note, the viewer's login).
  renderConflictInto(container, record, { compact = false, onDone, onOpen } = {}) {
    return renderConflictCard(container, record, { compact, viewer: this.identity()?.getActor?.() || this.configSync?.login || "",
      onResolve: choice => this.resolveConflict(record.id, choice), onDone,
      onOpen: onOpen || (() => this.revealConflict(record)) });
  }

  // Obsidian Git takeover (takeover.js), with device.json as loaded by this instance.
  localStore() { return { read: async () => this.local, write: async local => { this.local = local; await this.writeLocal(); } }; }
  async takeOverObsidianGit() { await takeOver(this.app, this.localStore()); }
  // Obsidian Git stops its own timers once this engine has proven that it can reach the repository: on the first cycle
  // that ends synced (or offline: the repository and upstream are fine), at boot or any time later in the session. The
  // branch synced then becomes this device's branch.
  claim(status) {
    if (this.claimed || this.claiming || !this.active || !["synced", "offline"].includes(status?.state)) return;
    if (!this.local.enabled || this.local.letObsidianGit) return;
    this.claiming = true;
    void (async () => {
      try {
        if (!this.local.branch && status.branch) { this.local.branch = status.branch; await this.writeLocal(); if (this.engine) this.engine.settings.branch = status.branch; }
        await this.takeOverObsidianGit();
        this.claimed = true; this.markActive();
      } catch (error) { this.lastError = error?.message || String(error); }
      finally { this.claiming = false; }
    })();
  }
  // Obsidian Git takes this device back: it would commit a member's own appearance as the team's, so the team's file
  // returns first (the overrides stay stored for when Orbit Sync syncs again).
  async releaseObsidianGit() { try { await this.configSync?.suspendAppearance?.(); } catch { /* The file stays as it is. */ } try { await this.configSync?.removeHook?.(); } catch { /* Best effort. */ } this.claimed = false; this.markActive(); await restoreObsidianGit(this.app, this.localStore()); }
  // Whether Orbit Sync has Obsidian Git's role on this device: its engine runs and the takeover holds (claimed in this
  // session, or Obsidian Git's earlier timers are kept in device.json).
  syncsDevice() {
    const engine = this.engine;
    return Boolean(this.active && engine && !engine.stopped && this.local.enabled && !this.local.letObsidianGit
      && engine.state?.state !== "unsupported" && (this.claimed || this.local.obsidianGit));
  }
  // body.orbit-sync-active hides Obsidian Git's status bar items (styles.css), which would repeat this item's state.
  markActive() { globalThis.document?.body?.classList?.toggle?.("orbit-sync-active", this.syncsDevice()); }

  // Status for the bar, the panel, Notify and agents.
  statusInfo() {
    const engine = this.engine?.status() || { state: "off", message: "", detail: "", at: 0, ahead: 0, behind: 0, skipped: [], paused: null, branch: "", upstream: "" };
    const state = (!this.local.enabled || this.local.letObsidianGit) && engine.state !== "unsupported" ? (engine.paused ? "paused" : "off") : engine.state;
    let config = null;
    try { config = this.configSync?.status?.() || null; } catch { config = null; }
    return { ...engine, state, unpushed: engine.ahead || 0, conflicts: this.store?.list().length || 0, config, detail: engine.detail || this.lastError || "",
      // A pulled tools/obsidian/layout.json waits for the next start or "Apply now".
      teamLayoutPending: Boolean(this.layoutSync?.pendingTeam), teamLayoutBlocked: this.layoutSync?.blocked || "" };
  }
  statusText(info) {
    const [, label] = STATE[info.state] || STATE.idle;
    let text = t(label, { time: info.at ? clock(info.at) : "" });
    if (info.state === "offline" && info.unpushed) text = t("Offline · {count} unpushed", { count: info.unpushed });
    if (["blocked", "unsupported", "error"].includes(info.state) && info.message && info.message !== "Sync failed") text = t(info.message);
    if (info.skipped?.length) text += ` · ${t("{count} files not synced", { count: info.skipped.length })}`;
    if (info.conflicts) text += ` · ${t("{count} conflicts kept", { count: info.conflicts })}`;
    // Changes to maintainer-managed files kept aside in the last hour.
    if (info.kept?.count && Date.now() - (info.kept.at || 0) < HOUR) text += ` · ${tx("{count} changes kept aside", { count: info.kept.count })}`;
    return text;
  }
  // The status bar and `orbit-sync:changed` (which Notify and others re-render on) follow only changes that show: the
  // engine reports its timer and step changes several times per cycle.
  render() {
    if (!this.statusEl) return;
    const info = this.statusInfo(), [icon] = STATE[info.state] || STATE.idle;
    const digest = JSON.stringify([info.state, info.message, info.detail, info.ahead, info.behind, info.conflicts, info.skipped?.length, info.setAside?.length,
      info.paused, info.staleLock, info.teamLayoutPending, info.teamLayoutBlocked, info.kept?.at, Math.floor((info.at || 0) / 60000), info.config?.state,
      info.config?.problems?.length, info.config?.pending?.length, info.config?.message, this.lastError, language()]);
    if (digest === this.renderDigest) return;
    this.renderDigest = digest;
    this.statusIcon.replaceChildren();
    try { setIcon(this.statusIcon, info.conflicts ? "git-merge" : icon); } catch { /* Icons are decoration. */ }
    this.statusEl.classList.toggle("is-syncing", info.state === "syncing");
    this.statusEl.classList.toggle("mod-warning", ["auth", "unavailable", "blocked", "error", "unsupported"].includes(info.state) || Boolean(info.conflicts));
    const full = this.statusText(info);
    this.statusLabel.textContent = info.state === "synced" && !info.conflicts && !info.skipped?.length ? clock(info.at) : full;
    this.statusEl.setAttribute("aria-label", full);
    this.markActive();
    this.app.workspace.trigger("orbit-sync:changed", info);
  }
  openPanel() { new SyncPanel(this).open(); }
  queueConflicts(delay = 300) {
    clearTimeout(this.conflictTimer);
    this.conflictTimer = setTimeout(() => { void this.store.load().then(() => this.render()); }, delay);
  }

  async syncNow() {
    if (!this.engine) throw new Error(t("Git sync needs Obsidian on a desktop computer."));
    if (!this.local.enabled || this.local.letObsidianGit) throw new Error(t("Git sync is off on this device. Turn it on in Orbit Sync's settings."));
    if (this.engine.state.state === "unsupported") throw new Error(t("Update Git to 2.38 or newer to use Orbit Sync"));
    this.engine.stopped = false;
    return this.engine.sync("manual");
  }
  async pause(ms = 0) {
    if (!this.engine) throw new Error(t("Git sync needs Obsidian on a desktop computer."));
    // A pause file means nothing to Obsidian Git: while it syncs this device, saying "paused" would be wrong.
    if (!this.local.enabled || this.local.letObsidianGit || this.engine.state.state === "unsupported") throw new Error(t("Orbit Sync is not syncing this device; Obsidian Git is. Pause Obsidian Git instead."));
    await this.engine.pause(Math.max(0, Number(ms) || 0), this.identity()?.getActor?.() || "");
    return this.statusInfo();
  }
  // Removes the pause; a cycle runs only while Orbit Sync syncs this device (never beside Obsidian Git).
  async resume() {
    if (!this.engine) throw new Error(t("Git sync needs Obsidian on a desktop computer."));
    const on = this.local.enabled && !this.local.letObsidianGit && this.engine.state.state !== "unsupported";
    if (on) this.engine.stopped = false;
    await this.engine.resume({ sync: on });
    return this.statusInfo();
  }
  async revealConflict(record) {
    if (record.kind !== "text" && record.kind !== "frontmatter") {
      const path = record.kind === "moved" ? record.copyPath : record.path;
      if (this.app.vault.getAbstractFileByPath(path)) await this.app.workspace.openLinkText(path, "", false);
      return { ok: true };
    }
    const { revealInNote } = require("../../orbit-collab-core/reveal");
    return revealInNote(this.app, { path: record.path, line: record.line, from: record.from, to: record.to, quote: record.quote });
  }
  // Notify's navigation: open the note at the conflict, flash it, then the resolver.
  async openConflict(id) {
    if (!this.store.get(id)) await this.store.load();
    const record = this.store.get(id);
    if (!record) throw new Error(t("This conflict was already resolved."));
    try { await this.revealConflict(record); } catch { /* The resolver still opens; it can open the note itself. */ }
    new ConflictModal(this, record).open();
    return { ok: true };
  }
  async resolveConflict(id, choice) {
    await this.store.resolve(id, choice);
    this.render(); this.engine?.touch();
    return { ok: true };
  }
  // JSON requests from agent sessions, routed here by agent.mjs for every sync.* operation.
  async request(input) {
    if (!input || typeof input !== "object" || Array.isArray(input) || typeof input.operation !== "string") throw new Error("Provide a JSON request object with an operation.");
    const strip = ({ config, ...info }) => ({ ...info, config: config ? { state: config.state, message: config.message } : null });
    switch (input.operation) {
      case "sync.status": return { ...strip(this.statusInfo()), conflicts: this.api.conflicts() };
      case "sync.pause": {
        const minutes = input.minutes === undefined ? 60 : Number(input.minutes);
        if (!Number.isFinite(minutes) || minutes < 0 || minutes > 7 * 24 * 60) throw new Error("minutes must be between 0 (until resumed) and 10080.");
        return strip(await this.pause(minutes * 60000));
      }
      case "sync.resume": return strip(await this.resume());
      case "sync.now": await this.syncNow(); return strip(this.statusInfo());
      default: throw new Error(`Unknown operation ${input.operation}. Use sync.status, sync.pause, sync.resume or sync.now.`);
    }
  }
};
