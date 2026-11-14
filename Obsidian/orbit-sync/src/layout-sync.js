"use strict";

// Team layout and per-account tabs (CONTRACT "Team configuration and layout").
// - The maintainer's sidebars (`left`, `right`, `left-ribbon` of workspace.getLayout(), volatile view state such as search
//   queries stripped) are the team layout in tools/obsidian/layout.json. Maintainer devices write it when the sidebars
//   change; every desktop device applies it at startup. A change during a session waits for the next start or a click.
// - The main area (open tabs) is per account: saved in account state (namespace "workspace", key "main") and applied at
//   startup when another device of the same account saved a newer one.
// Applying uses workspace.changeLayout with the current main area (or the account's), after saving open editors.
// The helpers at the top have no Obsidian imports, so a Node script can check them.

const { t } = require("../../orbit-core/runtime/i18n");
const { newId, isUuid } = require("../../orbit-core/runtime/ids");

// The default spelling; the file is addressed through ConfigSync.teamPath("layout.json") (Tools/obsidian or tools/obsidian).
const LAYOUT_FILE = "tools/obsidian/layout.json";
const SCHEMA = 1, MAX_TEXT = 262144, MAX_MAIN = 30000, MAX_TABS = 40;
const CAPTURE_MS = 4000, OWN_APPLY_MS = 6000, STARTUP_QUIET_MS = 8000;
// The account's tabs are read only at another device's start, so they are saved at most this often (each save is a
// synced commit), and when the window loses focus or the plugin unloads.
const MAIN_EVERY_MS = 120000;
const APPLIED_KEY = "orbit-sync-workspace-applied";
// View state that follows the person's current note or a search, not the arrangement.
const VOLATILE = new Set(["file", "query", "searchQuery", "showSearch"]);

const isObject = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const clone = value => JSON.parse(JSON.stringify(value));

// A sidebar tree without volatile view state.
function stripNode(node) {
  if (!isObject(node)) return null;
  const out = {};
  for (const key of ["id", "type", "direction", "width", "dimension", "collapsed", "currentTab", "pinned", "group"]) if (node[key] !== undefined) out[key] = node[key];
  if (Array.isArray(node.children)) out.children = node.children.map(stripNode).filter(Boolean);
  if (isObject(node.state)) {
    const state = { ...node.state };
    if (isObject(state.state)) state.state = Object.fromEntries(Object.entries(state.state).filter(([key]) => !VOLATILE.has(key)));
    out.state = state;
  }
  return out;
}
// { left, right, "left-ribbon" } of a layout, stripped; null when the layout has no sidebars.
function sidebarsOf(layout) {
  if (!isObject(layout) || !isObject(layout.left) || !isObject(layout.right)) return null;
  const out = { left: stripNode(layout.left), right: stripNode(layout.right) };
  if (isObject(layout["left-ribbon"])) out["left-ribbon"] = clone(layout["left-ribbon"]);
  return out;
}
// Comparable text: no IDs, sizes rounded, so a re-created leaf or a pixel of difference is not a change.
function sidebarKey(sidebars) {
  const walk = node => {
    if (Array.isArray(node)) return node.map(walk);
    if (!isObject(node)) return node;
    const out = {};
    for (const key of Object.keys(node).sort()) {
      if (key === "id" || key === "active") continue;
      out[key] = ["width", "dimension"].includes(key) && typeof node[key] === "number" ? Math.round(node[key] / 4) * 4 : walk(node[key]);
    }
    return out;
  };
  return JSON.stringify(walk(sidebars || null));
}
// True when any sidebar node holds a placeholder ghost leaf emitted while plugins unload or reload.
function hasGhostLeaf(sidebars) {
  const visit = node => {
    if (!isObject(node)) return false;
    if (node.state?.icon === "lucide-ghost" || node.state?.icon === "ghost") return true;
    return Array.isArray(node.children) && node.children.some(visit);
  };
  return Boolean(visit(sidebars?.left) || visit(sidebars?.right));
}

function validLayoutFile(value) {
  if (!isObject(value) || value.schema !== SCHEMA) return null;
  const tree = node => isObject(node) && typeof node.type === "string" && (node.children === undefined || (Array.isArray(node.children) && node.children.every(tree)));
  if (!tree(value.left) || !tree(value.right)) return null;
  if (JSON.stringify(value).length > MAX_TEXT) return null;
  return { left: value.left, right: value.right, ...(isObject(value["left-ribbon"]) ? { "left-ribbon": value["left-ribbon"] } : {}) };
}
// The main area reduced to tabs and the notes they show, small enough for account state; exists(path) drops tabs of
// notes this device does not have (when given).
function stripMain(main, exists = null) {
  let leaves = 0;
  const walk = node => {
    if (!isObject(node)) return null;
    if (node.type === "leaf") {
      const state = isObject(node.state) ? node.state : {}, inner = isObject(state.state) ? state.state : {};
      if (typeof state.type !== "string" || ++leaves > MAX_TABS) return null;
      if (inner.file !== undefined && (typeof inner.file !== "string" || (exists && !exists(inner.file)))) return null;
      const kept = Object.fromEntries(["file", "mode", "source"].filter(key => inner[key] !== undefined).map(key => [key, inner[key]]));
      return { id: node.id, type: "leaf", ...(node.pinned ? { pinned: true } : {}), state: { type: state.type, state: kept } };
    }
    const children = (Array.isArray(node.children) ? node.children : []).map(walk).filter(Boolean);
    if (!children.length) return null;
    const out = { id: node.id, type: node.type, children };
    for (const key of ["direction", "dimension", "currentTab", "stacked"]) if (node[key] !== undefined) out[key] = node[key];
    if (typeof out.currentTab === "number" && out.currentTab >= children.length) out.currentTab = 0;
    return out;
  };
  const value = walk(main);
  if (!value || JSON.stringify(value).length > MAX_MAIN) return null;
  return value;
}

class LayoutSync {
  constructor(plugin) {
    this.plugin = plugin; this.app = plugin.app;
    this.state = null; this.stateKey = ""; this.ownApply = 0; this.captureTimer = null; this.startupTimer = null; this.startupAt = 0; this.pendingTeam = false; this.blocked = ""; this.stopped = false;
  }
  get config() { return this.plugin.configSync; }
  get desktop() { try { return require("obsidian").Platform.isDesktopApp; } catch { return false; } }

  start() {
    this.startedAt = Date.now(); this.mainSavedAt = 0; this.mainDirty = false;
    // What this device's sidebars looked like when it last applied or wrote the team layout: only a change of its own
    // since then is captured, so a second maintainer device never writes its old sidebars back over a pulled layout.
    this.lastSidebarKey = this.currentSidebarKey();
    this.layoutRef = this.app.workspace.on("layout-change", () => this.onLayoutChange());
    // Leaving the window saves pending tabs too, within the same 2-minute limit (only unloading skips it).
    this.onBlur = () => { if (this.mainDirty) this.scheduleMain(); };
    window.addEventListener("blur", this.onBlur);
  }
  stop() {
    // Best effort, never blocking: the pending tabs go into account state, whose dispose writes them in the background.
    try { if (this.mainDirty) this.saveMain(this.state); } catch { /* Unloading. */ }
    this.stopped = true;
    if (this.layoutRef) this.app.workspace.offref(this.layoutRef);
    if (this.onBlur) window.removeEventListener("blur", this.onBlur);
    window.clearTimeout(this.captureTimer); window.clearTimeout(this.mainTimer); window.clearTimeout(this.startupTimer);
    this.captureTimer = null; this.mainTimer = null; this.startupTimer = null;
    const state = this.state; this.state = null;
    if (state) void state.dispose();
  }

  // Account state of the current actor ("workspace" namespace), recreated when the actor changes.
  async accountState() {
    const login = this.config?.login, { AccountState, deviceIdOf } = require("../../orbit-collab-core/account-state");
    if (!login) return null;
    let device = deviceIdOf(this.app);
    if (!device) {
      device = String(newId() || "").toLowerCase();
      if (!isUuid(device)) return null;
      try {
        if (typeof this.app?.saveLocalStorage === "function") this.app.saveLocalStorage("orbit-identity-device", device);
        else if (typeof globalThis?.localStorage?.setItem === "function") globalThis.localStorage.setItem("orbit-identity-device", device);
      } catch { /* Local storage may be unavailable in tests or restricted contexts. */ }
    }
    const key = `${login}\0${device}`;
    if (this.state && this.stateKey === key) { await this.state.load(); return this.state; }
    if (this.state) void this.state.dispose();
    try { this.state = new AccountState(this.app, { login: String(login).toLowerCase(), namespace: "workspace", device }); } catch { this.state = null; return null; }
    this.stateKey = key;
    await this.state.load();
    return this.state;
  }

  // Idle enough to rebuild the layout: no input for 5 s, no modal, menu or drag, no draft, no sync cycle.
  idle() {
    if (this.app.dragManager?.draggable) return false;
    try { return this.config ? this.config.idle(null) : false; } catch { return false; }
  }

  layoutPath() { return typeof this.config?.teamPath === "function" ? this.config.teamPath("layout.json") : LAYOUT_FILE; }
  currentSidebarKey() { try { return sidebarKey(sidebarsOf(this.app.workspace.getLayout())); } catch { return ""; } }
  onLayoutChange() {
    if (this.stopped || !this.desktop || !this.config?.ready) return;
    window.clearTimeout(this.captureTimer);
    this.captureTimer = window.setTimeout(() => { this.capture().catch(error => console.error("Orbit Sync: layout capture", error)); }, CAPTURE_MS);
  }
  // After the layout changed (not right after an apply, nor while the window is still starting): the maintainer's
  // sidebars become the team layout, and every account's main area goes to its account state.
  async capture() {
    if (this.stopped || !this.config?.ready || this.config.isReloading?.() || Date.now() - this.ownApply < OWN_APPLY_MS || Date.now() - (this.startedAt || 0) < STARTUP_QUIET_MS) return;
    let layout;
    try { layout = this.app.workspace.getLayout(); } catch { return; }
    const sidebars = sidebarsOf(layout), key = sidebarKey(sidebars);
    const paused = () => this.plugin.engine?.state?.state === "paused";
    // A pulled team layout waiting to be applied: this device's sidebars are the old ones, never written back.
    // Ghost leaves during plugin reload and paused sync cycles must never overwrite Tools/obsidian/layout.json or advance lastSidebarKey.
    if (this.config.role === "maintainer" && this.config.sync && sidebars && !this.pendingTeam && !this.config.isReloading?.() && !paused() && !hasGhostLeaf(sidebars)) {
      let exists = true, raw = null;
      const file = this.layoutPath();
      try { exists = await this.app.vault.adapter.exists(file); raw = exists ? await this.config.trustedJson(file) : null; } catch { raw = undefined; }
      if (this.stopped || this.config.isReloading?.() || paused()) return;
      const current = validLayoutFile(raw);
      // A layout file that exists but cannot be read or used is never overwritten by this device's sidebars.
      if (exists && !current) { this.config.problems?.set?.("layout", t("{path} cannot be read or is invalid; the team layout is not captured until it is fixed.", { path: file })); return; }
      this.config.problems?.delete?.("layout");
      if (!exists || (key !== this.lastSidebarKey && sidebarKey(sidebarsOf(current)) !== key)) {
        await this.config.serial(async () => {
          const span = this.plugin.log?.span?.("sync.layout-write");
          try { await this.config.writeJson(file, { schema: SCHEMA, by: this.config.login, ...sidebars }); } finally { span?.end?.(); }
        });
        this.plugin.engine?.touch();
      }
      this.lastSidebarKey = key;
    }
    if (paused()) return;
    // The tabs: marked dirty, saved at most every MAIN_EVERY_MS (also on blur; unthrottled only on unload).
    const state = await this.accountState().catch(() => null);
    if (!state || this.stopped) return;
    this.mainDirty = true;
    this.scheduleMain();
  }
  scheduleMain() {
    if (this.stopped) return;
    const wait = this.mainSavedAt + MAIN_EVERY_MS - Date.now();
    if (wait <= 0) { window.clearTimeout(this.mainTimer); this.mainTimer = null; this.saveMain(this.state); }
    else if (!this.mainTimer) this.mainTimer = window.setTimeout(() => { this.mainTimer = null; if (this.mainDirty) this.saveMain(this.state); }, wait);
  }
  // Writes the current main area to account state when it differs from the saved one (synchronous: no await, so it
  // also works while unloading).
  saveMain(state) {
    if (!state || state.disposed) return false;
    let layout;
    try { layout = this.app.workspace.getLayout(); } catch { return false; }
    this.mainDirty = false;
    const main = stripMain(layout?.main);
    if (!main || JSON.stringify(state.get("main")?.main ?? null) === JSON.stringify(main)) return false;
    this.mainSavedAt = Date.now();
    try { state.set("main", { main, active: typeof layout.active === "string" ? layout.active : "" }); }
    catch (error) { console.error("Orbit Sync: saving tabs", error); return false; }
    this.markApplied(state.stamp("main"));
    return true;
  }
  appliedAt() { try { return Number(this.app.loadLocalStorage?.(APPLIED_KEY)) || 0; } catch { return 0; } }
  markApplied(at) { try { this.app.saveLocalStorage?.(APPLIED_KEY, String(at || 0)); } catch { /* A convenience only. */ } }

  // Once per Obsidian session, before the startup views: the team sidebars and, when another device of this account
  // saved newer tabs, those tabs.
  async startup() {
    if (this.stopped || !this.desktop) return;
    this.startupAt = Date.now();
    const team = this.config?.sync ? validLayoutFile(await this.config.trustedJson(this.layoutPath()).catch(() => null)) : null;
    let main = null, mainAt = 0, mainActive = "";
    const state = await this.accountState().catch(() => null);
    const entry = state?.entries("main").get("main");
    if (entry && entry.device !== state.device && entry.at > this.appliedAt() && isObject(entry.value?.main)) {
      const exists = path => Boolean(this.app.vault.getAbstractFileByPath(path));
      main = stripMain(entry.value.main, exists);
      if (main) { mainAt = entry.at; mainActive = entry.value.active; }
    }
    for (let tries = 0; tries < 20 && !this.stopped; tries++) {
      if (this.startupInterrupted()) break;
      if (this.idleAtStart()) {
        const applied = await this.apply(team, main ? { main, active: mainActive } : null);
        if (applied && mainAt) this.markApplied(mainAt);
        return;
      }
      await new Promise(resolve => { this.startupTimer = window.setTimeout(() => { this.startupTimer = null; resolve(); }, 500); });
    }
    // The person started working or has unsaved drafts: abort layout reset so undo history and drafts stay intact.
    if (team) await this.teamChanged();
  }
  startupInterrupted() {
    if (this.config?.hasDrafts?.() || this.hasUnsavedWork()) return true;
    return Boolean(this.startupAt && (this.config?.lastInput || 0) > this.startupAt);
  }
  hasUnsavedWork() {
    try {
      const seen = [];
      if (typeof this.app.workspace?.iterateAllLeaves === "function") this.app.workspace.iterateAllLeaves(leaf => seen.push(leaf));
      else for (const type of ["markdown"]) seen.push(...(this.app.workspace?.getLeavesOfType?.(type) || []));
      for (const leaf of seen) {
        const view = leaf?.view;
        if (!view) continue;
        if (view.semaphores?.dirty || view.dirty === true || (typeof view.isDirty === "function" && view.isDirty())) return true;
        const cmState = view.editor?.cm?.state;
        if (cmState) {
          try {
            const hist = require("@codemirror/commands")?.undoDepth;
            if (typeof hist === "function" && hist(cmState) > 0) return true;
          } catch { /* CodeMirror optional in tests. */ }
        }
      }
    } catch { /* Workspace may not be ready. */ }
    return false;
  }
  // At startup the person has not typed yet: only modals, drags, unsaved editors and drafts count.
  idleAtStart() {
    if (this.startupInterrupted()) return false;
    if (this.app.dragManager?.draggable) return false;
    if (typeof document !== "undefined" && document.querySelector?.(".modal-container")) return false;
    return Date.now() - (this.config?.lastInput || 0) > 1500;
  }
  // tools/obsidian/layout.json changed during the session (pulled, or restored). It is not applied live: rebuilding the
  // layout resets the open editors' undo history. It applies at the next start; the status panel says so and offers
  // "Apply now" (also the command "Apply team layout").
  async teamChanged() {
    if (this.stopped || !this.desktop) return;
    const team = validLayoutFile(await this.config?.trustedJson(this.layoutPath()).catch(() => null));
    let current = null;
    try { current = this.app.workspace.getLayout(); } catch { /* No layout yet. */ }
    const pending = Boolean(team) && sidebarKey(sidebarsOf(current)) !== sidebarKey(sidebarsOf(team));
    if (pending !== this.pendingTeam) { this.pendingTeam = pending; this.plugin.render?.(); }
  }
  // On the person's request (their click is the input, so no idle wait): a running sync cycle is waited for; a drag or
  // unsaved text outside a note keeps it pending, with the reason in the status (`teamLayoutBlocked`). Resolves after
  // the layout was applied; throws with the reason otherwise, never silently.
  async applyTeamNow() {
    if (this.stopped || !this.desktop) throw new Error("The team layout applies on desktop devices only.");
    const engine = this.plugin.engine;
    for (let tries = 0; engine && tries < 120 && (engine.running || engine.busy?.()); tries++) {
      try { await engine.running; } catch { /* The cycle reported its own error. */ }
      await engine.idle?.();
    }
    const block = reason => { this.blocked = reason; this.plugin.render?.(); throw new Error(reason); };
    if (this.app.dragManager?.draggable) block("A drag is in progress; apply the team layout when it ends.");
    if (this.config?.hasDrafts?.()) block("Unsaved text is open outside a note; save or close it, then apply the team layout.");
    const team = validLayoutFile(await this.config?.trustedJson(this.layoutPath()).catch(() => null));
    if (!team) block("There is no team layout yet.");
    await this.apply(team, null);
    this.blocked = "";
    await this.teamChanged();
    if (this.pendingTeam) block("The team layout could not be applied; Obsidian refused the layout change.");
    this.plugin.render?.();
    return true;
  }
  // One changeLayout with the given sidebars and main area; nothing happens when both already match.
  async apply(team, account) {
    const ws = this.app.workspace;
    if (typeof ws.changeLayout !== "function" || typeof ws.getLayout !== "function") return false;
    const current = ws.getLayout();
    const sidebars = team && sidebarKey(sidebarsOf(current)) !== sidebarKey(sidebarsOf(team)) ? team : null;
    if (!sidebars && !account) return false;
    try { await this.plugin.saveEditors?.(); } catch { /* Views that cannot save keep their text; nothing is lost on disk. */ }
    const next = { ...current, ...(sidebars ? clone(sidebars) : {}) };
    if (account) { next.main = clone(account.main); if (account.active) next.active = account.active; }
    this.ownApply = Date.now();
    try { await ws.changeLayout(next); return true; }
    catch (error) { console.error("Orbit Sync: applying the layout", error); return false; }
    finally { this.ownApply = Date.now(); this.lastSidebarKey = this.currentSidebarKey(); }
  }
}

module.exports = { LayoutSync, LAYOUT_FILE, sidebarsOf, sidebarKey, stripMain, validLayoutFile, stripNode, hasGhostLeaf };
