"use strict";
const { Plugin, PluginSettingTab, Setting, Modal, MarkdownView, Platform, setIcon } = require("obsidian");
const { t, language, configureI18n } = require("../../orbit-collab-core/i18n");
const { createGit } = require("./git");
const { SyncEngine } = require("./engine");
const { ConflictStore, ConflictModal } = require("./conflicts");
const { takeOver, restoreObsidianGit, restoreValues, fileStore } = require("./takeover");
const configSyncModule = require("./config-sync");
const ConfigSync = configSyncModule.ConfigSync || configSyncModule;

const CONFLICTS = "Agent/collaboration/conflicts", HOUR = 3600000;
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

// Status details: what happened last, the error text, unsynced files, settings sync, the open conflicts, and the two actions.
class SyncPanel extends Modal {
  constructor(plugin) { super(plugin.app); this.plugin = plugin; }
  onOpen() {
    this.modalEl.classList.add("orbit-ui-modal", "orbit-sync-panel");
    this.render();
    this.off = this.app.workspace.on("orbit-sync:changed", () => this.render());
  }
  onClose() { if (this.off) this.app.workspace.offref(this.off); this.contentEl.replaceChildren(); }
  render() {
    const plugin = this.plugin, info = plugin.statusInfo(), root = this.contentEl;
    root.replaceChildren();
    const hero = node(root, "header", undefined, "orbit-ui-modal-hero"), title = node(hero, "h2", t("Orbit Sync"));
    title.id = "orbit-sync-panel-title"; this.modalEl.removeAttribute("aria-label"); this.modalEl.setAttribute("aria-labelledby", title.id);
    node(hero, "p", plugin.statusText(info), "orbit-sync-panel-state");
    const facts = node(root, "dl", undefined, "orbit-sync-facts");
    const fact = (label, value) => { if (!value && value !== 0) return; node(facts, "dt", t(label)); node(facts, "dd", String(value)); };
    fact("Branch", info.branch && info.upstream ? `${info.branch} → ${info.upstream}` : info.branch);
    fact("Last synced", info.at ? new Date(info.at).toLocaleString(language()) : t("Not yet"));
    if (info.ahead) fact("Unpushed commits", info.ahead);
    if (info.paused) fact("Paused until", info.paused.until ? new Date(info.paused.until).toLocaleString(language()) : t("Resumed by hand"));
    if (info.detail) {
      const box = node(root, "section", undefined, "orbit-ui-modal-section");
      node(box, "h3", t("Last error"), "orbit-ui-section-title");
      node(box, "pre", info.detail.slice(0, 1200), "orbit-sync-error-text");
    }
    if (info.skipped.length) {
      const box = node(root, "section", undefined, "orbit-ui-modal-section");
      node(box, "h3", t("Not synced"), "orbit-ui-section-title");
      const list = node(box, "ul", undefined, "orbit-sync-list");
      for (const item of info.skipped) node(list, "li", `${item.path}: ${t(item.reason)}`);
    }
    if (info.setAside?.length) {
      const box = node(root, "section", undefined, "orbit-ui-modal-section");
      node(box, "h3", t("Set aside as copies"), "orbit-ui-section-title");
      const list = node(box, "ul", undefined, "orbit-sync-list");
      for (const item of info.setAside) node(list, "li", `${item.path} → ${item.copy}`);
    }
    const config = info.config;
    if (config && (config.message || config.problems?.length || config.pending?.length)) {
      const box = node(root, "section", undefined, "orbit-ui-modal-section");
      node(box, "h3", t("Team settings"), "orbit-ui-section-title");
      if (config.message) node(box, "p", t(config.message), "orbit-ui-meta");
      const list = node(box, "ul", undefined, "orbit-sync-list");
      for (const item of [...(config.problems || []), ...(config.pending || [])]) node(list, "li", typeof item === "string" ? t(item) : t(item?.message || String(item)));
    }
    const conflicts = plugin.store.list();
    if (conflicts.length) {
      const box = node(root, "section", undefined, "orbit-ui-modal-section");
      node(box, "h3", t("Conflicts kept ({count})", { count: conflicts.length }), "orbit-ui-section-title");
      const list = node(box, "ul", undefined, "orbit-sync-list orbit-sync-conflicts");
      for (const record of conflicts) {
        const item = node(list, "li"), link = button(item, record.path, () => { this.close(); void plugin.run(() => plugin.openConflict(record.id)); }, "mod-quiet mod-small");
        link.setAttribute("aria-label", t("Resolve the conflict in {path}", { path: record.path }));
        node(item, "span", ` · ${clock(record.at)}`, "orbit-ui-meta");
      }
    }
    this.errorEl = node(root, "p", "", "orbit-sync-error"); this.errorEl.setAttribute("role", "alert");
    const footer = node(root, "div", undefined, "orbit-ui-modal-footer");
    node(footer, "span", undefined, "orbit-ui-spacer");
    const act = action => async () => { this.errorEl.textContent = ""; try { await action(); } catch (error) { this.errorEl.textContent = t(error?.message || "Sync failed"); } };
    if (info.staleLock) button(footer, t("Remove stale lock"), act(() => plugin.engine?.removeStaleLock()), "mod-warning");
    if (info.paused) button(footer, t("Resume"), act(() => plugin.resume()));
    else button(footer, t("Pause 1 hour"), act(() => plugin.pause(HOUR)));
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
    configureI18n(() => this.app.plugins?.plugins?.["orbit-identity"]?.settings?.language || "zh-CN");
    this.local = { ...DEFAULTS, ...(await this.readLocal()) };
    this.store = new ConflictStore(this);
    try { this.configSync = new ConfigSync(this); } catch (error) { this.configSync = null; this.lastError = error?.message || String(error); }
    this.statusEl = this.addStatusBarItem();
    this.statusEl.classList.add("orbit-sync-status", "mod-clickable");
    this.statusEl.setAttribute("role", "button"); this.statusEl.setAttribute("tabindex", "0"); this.statusEl.setAttribute("data-tooltip-position", "top");
    this.statusIcon = node(this.statusEl, "span", undefined, "orbit-sync-status-icon"); this.statusIcon.setAttribute("aria-hidden", "true");
    this.statusLabel = node(this.statusEl, "span", "", "orbit-sync-status-text");
    this.registerDomEvent(this.statusEl, "click", () => this.openPanel());
    this.registerDomEvent(this.statusEl, "keydown", event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); this.openPanel(); } });
    this.addSettingTab(new SyncSettings(this.app, this));
    this.addCommand({ id: "sync-now", name: t("Sync now"), callback: () => { void this.run(() => this.syncNow()); } });
    this.addCommand({ id: "pause-sync", name: t("Pause sync"), callback: () => { void this.run(() => this.pause(0)); } });
    this.addCommand({ id: "resume-sync", name: t("Resume sync"), callback: () => { void this.run(() => this.resume()); } });
    this.addCommand({ id: "open-status", name: t("Show sync status"), callback: () => this.openPanel() });
    this.api = Object.freeze({ version: 1, status: () => this.statusInfo(), syncNow: () => this.syncNow(), pause: ms => this.pause(ms), resume: () => this.resume(),
      conflicts: () => this.store.list().map(record => this.store.summary(record)), openConflict: id => this.openConflict(id),
      resolveConflict: (id, choice) => this.resolveConflict(id, choice), request: input => this.request(input) });
    const touch = file => { if (typeof file?.path === "string" && file.path.startsWith(`${CONFLICTS}/`)) this.queueConflicts(); this.engine?.touch(); };
    for (const name of ["modify", "create", "delete"]) this.registerEvent(this.app.vault.on(name, touch));
    this.registerEvent(this.app.vault.on("rename", (file, old) => { if (String(old).startsWith(`${CONFLICTS}/`)) this.queueConflicts(); touch(file); }));
    this.registerDomEvent(window, "focus", () => { if (this.engine && !this.engine.stopped && Date.now() - (this.engine.status().at || 0) > 5000) void this.engine.sync("focus"); });
    this.render();
    this.app.workspace.onLayoutReady(() => { void this.run(() => this.boot()); });
  }
  onunload() {
    this.active = false; clearTimeout(this.conflictTimer);
    // A running cycle finishes under the vault lock; the next instance's cycles wait for it there.
    this.engine?.stop();
    try { this.configSync?.stop(); } catch { /* Stopping is best effort. */ }
    this.api = undefined;
    // Turned off or uninstalled (not a planned reload, not Obsidian quitting): Obsidian Git gets its timers back, so the
    // device never silently stops syncing. The saved values are copied now: uninstalling deletes device.json right after
    // this unload. The check runs from a timer that holds only `app` and this copy.
    const app = this.app, id = this.manifest.id, dir = this.manifest.dir, plugin = this, saved = this.local?.obsidianGit ? { ...this.local.obsidianGit } : null;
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
  conflictFolder() { return CONFLICTS; }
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
    try { await this.configSync.start(); } catch (error) { this.lastError = error?.message || String(error); this.render(); }
  }
  // Stops the timers and waits for a cycle in progress, so a new engine never starts beside a running one.
  async stopEngine() {
    const engine = this.engine;
    if (!engine) return;
    engine.stop();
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
    const git = createGit({ execFile, cwd: root, binary, env: process.env });
    return new SyncEngine({ git, fs, root, settings: { fetchMs: Math.max(5, Number(this.local.fetchSeconds) || 10) * 1000, conflictFolder: CONFLICTS, branch: this.local.branch || "" },
      hooks: {
        onStatus: status => { this.render(); this.claim(status); },
        saveEditors: () => this.saveEditors(),
        afterIntegrate: input => this.afterIntegrate(input),
        filterCommit: paths => (this.configSync?.filterCommit ? this.configSync.filterCommit(paths) : { stage: paths, revert: [] }),
        afterRevert: paths => this.configSync?.afterRevert?.(paths),
        members: () => this.identity()?.getMembers?.() || [],
        onConflicts: () => this.queueConflicts(0),
      } });
  }

  // Editor safety: open editors are saved before the commit, so the cycle carries what was typed. Integration changes files
  // on disk only through a fast-forward to a finished merge; Obsidian 1.14 merges such a change into an editor that has
  // unsaved text and reloads a clean one (verified in an isolated host), so no editor text is replaced here.
  markdownViews() { return this.app.workspace.getLeavesOfType("markdown").map(leaf => leaf.view).filter(view => view instanceof MarkdownView && view.file && view.editor); }
  async saveEditors() { for (const view of this.markdownViews()) { try { await view.save(); } catch { /* A view that cannot save keeps its text; the next cycle retries. */ } } }
  async afterIntegrate({ changed }) {
    try { await this.configSync?.afterIntegrate?.(changed); } catch (error) { this.lastError = error?.message || String(error); this.render(); }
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
        this.claimed = true;
      } catch (error) { this.lastError = error?.message || String(error); }
      finally { this.claiming = false; }
    })();
  }
  async releaseObsidianGit() { this.claimed = false; await restoreObsidianGit(this.app, this.localStore()); }

  // Status for the bar, the panel, Notify and agents.
  statusInfo() {
    const engine = this.engine?.status() || { state: "off", message: "", detail: "", at: 0, ahead: 0, behind: 0, skipped: [], paused: null, branch: "", upstream: "" };
    const state = (!this.local.enabled || this.local.letObsidianGit) && engine.state !== "unsupported" ? (engine.paused ? "paused" : "off") : engine.state;
    let config = null;
    try { config = this.configSync?.status?.() || null; } catch { config = null; }
    return { ...engine, state, unpushed: engine.ahead || 0, conflicts: this.store?.list().length || 0, config, detail: engine.detail || this.lastError || "" };
  }
  statusText(info) {
    const [, label] = STATE[info.state] || STATE.idle;
    let text = t(label, { time: info.at ? clock(info.at) : "" });
    if (info.state === "offline" && info.unpushed) text = t("Offline · {count} unpushed", { count: info.unpushed });
    if (["blocked", "unsupported", "error"].includes(info.state) && info.message && info.message !== "Sync failed") text = t(info.message);
    if (info.skipped?.length) text += ` · ${t("{count} files not synced", { count: info.skipped.length })}`;
    if (info.conflicts) text += ` · ${t("{count} conflicts kept", { count: info.conflicts })}`;
    return text;
  }
  render() {
    if (!this.statusEl) return;
    const info = this.statusInfo(), [icon] = STATE[info.state] || STATE.idle;
    this.statusIcon.replaceChildren();
    try { setIcon(this.statusIcon, info.conflicts ? "git-merge" : icon); } catch { /* Icons are decoration. */ }
    this.statusEl.classList.toggle("is-syncing", info.state === "syncing");
    this.statusEl.classList.toggle("mod-warning", ["auth", "unavailable", "blocked", "error", "unsupported"].includes(info.state) || Boolean(info.conflicts));
    const full = this.statusText(info);
    this.statusLabel.textContent = info.state === "synced" && !info.conflicts && !info.skipped?.length ? clock(info.at) : full;
    this.statusEl.setAttribute("aria-label", full);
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
