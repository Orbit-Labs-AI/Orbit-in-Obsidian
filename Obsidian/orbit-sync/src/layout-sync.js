"use strict";

const { t } = require("../../orbit-core/runtime/i18n");
const { newId, isUuid } = require("../../orbit-core/runtime/ids");

const LAYOUT_FILE = "tools/obsidian/layout.json";
const SCHEMA = 1, MAX_TEXT = 262144, MAX_MAIN = 30000, MAX_TABS = 40;
const CAPTURE_MS = 4000, OWN_APPLY_MS = 6000, STARTUP_QUIET_MS = 8000;
const MAIN_EVERY_MS = 120000;
const APPLIED_KEY = "orbit-sync-workspace-applied";
const VOLATILE = new Set(["file", "query", "searchQuery", "showSearch"]);

const isObject = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const clone = value => JSON.parse(JSON.stringify(value));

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
function sidebarsOf(layout) {
  if (!isObject(layout) || !isObject(layout.left) || !isObject(layout.right)) return null;
  const out = { left: stripNode(layout.left), right: stripNode(layout.right) };
  if (isObject(layout["left-ribbon"])) out["left-ribbon"] = clone(layout["left-ribbon"]);
  return out;
}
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
    this.lastSidebarKey = this.currentSidebarKey();
    this.layoutRef = this.app.workspace.on("layout-change", () => this.onLayoutChange());
    this.onBlur = () => { if (this.mainDirty) this.scheduleMain(); };
    window.addEventListener("blur", this.onBlur);
  }
  stop() {
    try { if (this.mainDirty) this.saveMain(this.state); } catch {}
    this.stopped = true;
    if (this.layoutRef) this.app.workspace.offref(this.layoutRef);
    if (this.onBlur) window.removeEventListener("blur", this.onBlur);
    window.clearTimeout(this.captureTimer); window.clearTimeout(this.mainTimer); window.clearTimeout(this.startupTimer);
    this.captureTimer = null; this.mainTimer = null; this.startupTimer = null;
    const state = this.state; this.state = null;
    if (state) void state.dispose();
  }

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
      } catch {}
    }
    const key = `${login}\0${device}`;
    if (this.state && this.stateKey === key) { await this.state.load(); return this.state; }
    if (this.state) void this.state.dispose();
    try { this.state = new AccountState(this.app, { login: String(login).toLowerCase(), namespace: "workspace", device }); } catch { this.state = null; return null; }
    this.stateKey = key;
    await this.state.load();
    return this.state;
  }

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
  async capture() {
    if (this.stopped || !this.config?.ready || this.config.isReloading?.() || Date.now() - this.ownApply < OWN_APPLY_MS || Date.now() - (this.startedAt || 0) < STARTUP_QUIET_MS) return;
    let layout;
    try { layout = this.app.workspace.getLayout(); } catch { return; }
    const sidebars = sidebarsOf(layout), key = sidebarKey(sidebars);
    const paused = () => this.plugin.engine?.state?.state === "paused";
    if (this.config.role === "maintainer" && this.config.sync && sidebars && !this.pendingTeam && !this.config.isReloading?.() && !paused() && !hasGhostLeaf(sidebars)) {
      let exists = true, raw = null;
      const file = this.layoutPath();
      try { exists = await this.app.vault.adapter.exists(file); raw = exists ? await this.config.trustedJson(file) : null; } catch { raw = undefined; }
      if (this.stopped || this.config.isReloading?.() || paused()) return;
      const current = validLayoutFile(raw);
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
  markApplied(at) { try { this.app.saveLocalStorage?.(APPLIED_KEY, String(at || 0)); } catch {} }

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
          } catch {}
        }
      }
    } catch {}
    return false;
  }
  idleAtStart() {
    if (this.startupInterrupted()) return false;
    if (this.app.dragManager?.draggable) return false;
    if (typeof document !== "undefined" && document.querySelector?.(".modal-container")) return false;
    return Date.now() - (this.config?.lastInput || 0) > 1500;
  }
  async teamChanged() {
    if (this.stopped || !this.desktop) return;
    const team = validLayoutFile(await this.config?.trustedJson(this.layoutPath()).catch(() => null));
    let current = null;
    try { current = this.app.workspace.getLayout(); } catch {}
    const pending = Boolean(team) && sidebarKey(sidebarsOf(current)) !== sidebarKey(sidebarsOf(team));
    if (pending !== this.pendingTeam) { this.pendingTeam = pending; this.plugin.render?.(); }
  }
  async applyTeamNow() {
    if (this.stopped || !this.desktop) throw new Error("The team layout applies on desktop devices only.");
    const engine = this.plugin.engine;
    for (let tries = 0; engine && tries < 120 && (engine.running || engine.busy?.()); tries++) {
      try { await engine.running; } catch {}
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
  async apply(team, account) {
    const ws = this.app.workspace;
    if (typeof ws.changeLayout !== "function" || typeof ws.getLayout !== "function") return false;
    const current = ws.getLayout();
    const sidebars = team && sidebarKey(sidebarsOf(current)) !== sidebarKey(sidebarsOf(team)) ? team : null;
    if (!sidebars && !account) return false;
    try { await this.plugin.saveEditors?.(); } catch {}
    const next = { ...current, ...(sidebars ? clone(sidebars) : {}) };
    if (account) { next.main = clone(account.main); if (account.active) next.active = account.active; }
    this.ownApply = Date.now();
    try { await ws.changeLayout(next); return true; }
    catch (error) { console.error("Orbit Sync: applying the layout", error); return false; }
    finally { this.ownApply = Date.now(); this.lastSidebarKey = this.currentSidebarKey(); }
  }
}

module.exports = { LayoutSync, LAYOUT_FILE, sidebarsOf, sidebarKey, stripMain, validLayoutFile, stripNode, hasGhostLeaf };
