"use strict";

const { t } = require("../../orbit-core/runtime/i18n");
const sidebarTabs = () => require("../../orbit-core/runtime/sidebar-tabs");

const LAYOUT_FILE = "tools/obsidian/layout.json";
const LAYOUT_SCHEMA = 1;
const LAYOUT_MAX_CHARS = 262144;
const TABS_MAX_CHARS = 30000;
const TABS_MAX_LEAVES = 40;
const LAYOUT_CAPTURE_DELAY_MS = 4000;
const OWN_APPLY_QUIET_MS = 6000;
const STARTUP_QUIET_MS = 8000;
const CAPTURE_DEFERRALS_MAX = 30;
const TABS_SAVE_INTERVAL_MS = 10 * 60000;
const TABS_BLUR_SAVE_GAP_MS = 2 * 60000;
const PRELOAD_WAIT_MS = 1500;
const ENGINE_WAIT_TRIES = 120;
const TABS_APPLIED_STORAGE_KEY = "orbit-sync-workspace-applied";
const VERIFIED_LAYOUT_STORAGE_KEY = "orbit-sync-team-layout";
const LAYOUT_ACCOUNT_STORAGE_KEY = "orbit-sync-layout-account";
const VERIFIED_LAYOUT_FORMAT = 1;
const SIDES = Object.freeze(["left", "right"]);
const VOLATILE_VIEW_STATE_KEYS = new Set(["file", "query", "searchQuery", "showSearch"]);
const CAPTURED_NODE_KEYS = Object.freeze(["id", "type", "direction", "width", "collapsed", "currentTab", "pinned", "group"]);
const GOVERNED_NODE_KEYS = Object.freeze(["type", "direction"]);
const ACCOUNT_TABS_FILE = /^workspace--([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\.json$/;
const RIBBON_ID_ALIASES = Object.freeze({
  "orbit-notify:Orbit 通知": "orbit-notify:Orbit Notify",
  "orbit-notify:Orbit notifications": "orbit-notify:Orbit Notify",
  "orbit-board:打开 Orbit 看板": "orbit-board:Orbit Board",
  "orbit-board:Open Orbit Board": "orbit-board:Orbit Board",
});

const isObject = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const clone = value => JSON.parse(JSON.stringify(value));
const messageOf = error => String(error?.message || error || "Error");
const settled = promise => Promise.resolve(promise).catch(() => null);

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (!isObject(value)) return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
}

const withoutVolatileState = state => Object.fromEntries(Object.entries(state).filter(([key]) => !VOLATILE_VIEW_STATE_KEYS.has(key)));

function stripNode(node) {
  if (!isObject(node)) return null;
  const out = {};
  for (const key of CAPTURED_NODE_KEYS) if (node[key] !== undefined) out[key] = node[key];
  if (Array.isArray(node.children)) out.children = node.children.map(stripNode).filter(Boolean);
  if (isObject(node.state)) {
    const state = { ...node.state };
    if (isObject(state.state)) state.state = withoutVolatileState(state.state);
    out.state = state;
  }
  return out;
}

function sidebarsOf(layout) {
  if (!isObject(layout) || !isObject(layout.left) || !isObject(layout.right)) return null;
  const out = { left: stripNode(layout.left), right: stripNode(layout.right) };
  if (isObject(layout["left-ribbon"])) {
    out["left-ribbon"] = clone(layout["left-ribbon"]);
    if (isObject(out["left-ribbon"].hiddenItems)) out["left-ribbon"].hiddenItems = withoutReplacedIds(out["left-ribbon"].hiddenItems);
  }
  return out;
}

function governedNode(node) {
  if (!isObject(node)) return null;
  const out = {};
  for (const key of GOVERNED_NODE_KEYS) if (node[key] !== undefined) out[key] = node[key];
  if (Array.isArray(node.children)) out.children = node.children.map(governedNode).filter(Boolean);
  if (isObject(node.state)) out.state = { type: node.state.type ?? null, state: isObject(node.state.state) ? withoutVolatileState(node.state.state) : null };
  return out;
}

const structureKey = (node, side = "") => JSON.stringify(canonical(governedNode(side === "right" ? sidebarTabs().withoutTabs(node, sidebarTabs().DEVICE_TABS) : node)));
const ribbonOf = layout => (isObject(layout?.["left-ribbon"]?.hiddenItems) ? layout["left-ribbon"].hiddenItems : null);
const ribbonKey = id => (Object.hasOwn(RIBBON_ID_ALIASES, id) ? RIBBON_ID_ALIASES[id] : id);

function canonicalRibbon(ribbon) {
  const out = new Map();
  if (!isObject(ribbon)) return {};
  for (const id of Object.keys(ribbon)) {
    const key = ribbonKey(id);
    if (id === key) out.delete(key);
    else if (out.has(key)) continue;
    out.set(key, ribbon[id] === true);
  }
  return Object.fromEntries(out);
}

function withoutReplacedIds(ribbon) {
  if (!isObject(ribbon)) return ribbon;
  const ids = Object.keys(ribbon), current = new Set(ids.filter(id => ribbonKey(id) === id));
  return Object.fromEntries(ids.filter(id => ribbonKey(id) === id || !current.has(ribbonKey(id))).map(id => [id, ribbon[id]]));
}

function listedRibbon(device, team) {
  if (!isObject(device) || !isObject(team)) return [];
  return Object.keys(device).filter(id => Object.hasOwn(team, id)).map(id => [id, device[id] === true]);
}

function teamRibbonView(device, team) {
  if (!isObject(device) || !isObject(team)) return [];
  return Object.keys(team).filter(id => Object.hasOwn(device, id)).map(id => [id, team[id] === true]);
}

function sameTeamLayout(layout, team) {
  if (!isObject(team)) return true;
  for (const side of SIDES) if (isObject(team[side]) && structureKey(layout?.[side], side) !== structureKey(team[side], side)) return false;
  const teamRibbon = ribbonOf(team);
  if (!teamRibbon) return true;
  const device = canonicalRibbon(ribbonOf(layout)), listed = canonicalRibbon(teamRibbon);
  return JSON.stringify(listedRibbon(device, listed)) === JSON.stringify(teamRibbonView(device, listed));
}

function captureKey(layout) {
  const ribbon = withoutReplacedIds(ribbonOf(layout));
  return JSON.stringify([structureKey(layout?.left, "left"), structureKey(layout?.right, "right"), ribbon ? Object.keys(ribbon).map(id => [id, ribbon[id] === true]) : null]);
}

function mergeRibbon(device, team) {
  const deviceIds = isObject(device) ? Object.keys(device) : [];
  const listed = canonicalRibbon(team), teamIds = Object.keys(listed), realOf = new Map();
  for (const id of deviceIds) { const key = ribbonKey(id); if (!realOf.has(key) || id === key) realOf.set(key, id); }
  const shared = teamIds.filter(key => realOf.has(key));
  const order = [];
  let nextShared = 0, lastTeamSlot = -1;
  for (const id of deviceIds) {
    const key = ribbonKey(id);
    if (!Object.hasOwn(listed, key)) { order.push([id, device[id] === true]); continue; }
    if (realOf.get(key) !== id) { order.push([id, listed[key]]); continue; }
    const next = shared[nextShared++];
    order.push([realOf.get(next), listed[next]]);
    lastTeamSlot = order.length - 1;
  }
  order.splice(lastTeamSlot + 1, 0, ...teamIds.filter(key => !realOf.has(key)).map(key => [key, listed[key]]));
  return Object.fromEntries(order);
}

function keepOwnSizes(sidebar, own) {
  const sizes = new Map();
  const collect = node => {
    if (!isObject(node)) return;
    if (typeof node.id === "string" && node.dimension !== undefined) sizes.set(node.id, node.dimension);
    for (const child of Array.isArray(node.children) ? node.children : []) collect(child);
  };
  const apply = node => {
    if (!isObject(node)) return;
    delete node.dimension;
    if (typeof node.id === "string" && sizes.has(node.id)) node.dimension = sizes.get(node.id);
    for (const child of Array.isArray(node.children) ? node.children : []) apply(child);
  };
  collect(own);
  apply(sidebar);
  return sidebar;
}

function withTeamLayout(layout, team) {
  const base = isObject(layout) ? layout : {};
  const next = { ...base };
  for (const side of SIDES) {
    if (!isObject(team?.[side]) || structureKey(base[side], side) === structureKey(team[side], side)) continue;
    const own = isObject(base[side]) ? base[side] : {};
    const sidebar = keepOwnSizes(side === "right" ? sidebarTabs().withDeviceTabs(clone(team[side]), own) : clone(team[side]), own);
    if (own.width !== undefined) sidebar.width = own.width;
    if (own.collapsed !== undefined) sidebar.collapsed = own.collapsed; else delete sidebar.collapsed;
    next[side] = sidebar;
  }
  const teamRibbon = ribbonOf(team);
  if (teamRibbon) next["left-ribbon"] = { ...(isObject(base["left-ribbon"]) ? base["left-ribbon"] : {}), hiddenItems: mergeRibbon(ribbonOf(base), teamRibbon) };
  return next;
}

function validLayoutFile(value) {
  if (!isObject(value) || value.schema !== LAYOUT_SCHEMA) return null;
  const tree = node => isObject(node) && typeof node.type === "string" && (node.children === undefined || (Array.isArray(node.children) && node.children.every(tree)));
  if (!tree(value.left) || !tree(value.right)) return null;
  if (JSON.stringify(value).length > LAYOUT_MAX_CHARS) return null;
  return { left: value.left, right: value.right, ...(isObject(value["left-ribbon"]) ? { "left-ribbon": value["left-ribbon"] } : {}) };
}

function stripMain(main, exists = null) {
  let leaves = 0;
  const walk = node => {
    if (!isObject(node)) return null;
    if (node.type === "leaf") {
      const state = isObject(node.state) ? node.state : {}, inner = isObject(state.state) ? state.state : {};
      if (typeof state.type !== "string" || ++leaves > TABS_MAX_LEAVES) return null;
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
  if (!value || JSON.stringify(value).length > TABS_MAX_CHARS) return null;
  return value;
}

function hasGhostLeaf(sidebars) {
  const visit = node => {
    if (!isObject(node)) return false;
    if (node.state?.icon === "lucide-ghost" || node.state?.icon === "ghost") return true;
    return Array.isArray(node.children) && node.children.some(visit);
  };
  return Boolean(visit(sidebars?.left) || visit(sidebars?.right));
}

function readStorage(app, key) {
  try { return typeof app?.loadLocalStorage === "function" ? app.loadLocalStorage(key) : null; } catch { return null; }
}

function writeStorage(app, key, value) {
  try { if (typeof app?.saveLocalStorage === "function") app.saveLocalStorage(key, value); } catch { return; }
}

function readVerifiedLayout(app) {
  let value = readStorage(app, VERIFIED_LAYOUT_STORAGE_KEY);
  if (typeof value === "string") { try { value = JSON.parse(value); } catch { return null; } }
  if (!isObject(value) || value.v !== VERIFIED_LAYOUT_FORMAT || !isObject(value.layout)) return null;
  return validLayoutFile({ ...value.layout, schema: LAYOUT_SCHEMA });
}

function rememberVerifiedLayout(app, team) {
  if (!isObject(team)) return false;
  const layout = validLayoutFile({ ...team, schema: LAYOUT_SCHEMA });
  if (!layout) return false;
  const known = readVerifiedLayout(app);
  if (known && JSON.stringify(canonical(known)) === JSON.stringify(canonical(layout))) return false;
  writeStorage(app, VERIFIED_LAYOUT_STORAGE_KEY, { v: VERIFIED_LAYOUT_FORMAT, at: Date.now(), layout });
  return true;
}

function forgetVerifiedLayout(app) {
  if (readStorage(app, VERIFIED_LAYOUT_STORAGE_KEY) !== null) writeStorage(app, VERIFIED_LAYOUT_STORAGE_KEY, null);
}

function withinWait(promise, waitMs) {
  let timer = null;
  const expired = new Promise(resolve => { timer = setTimeout(() => resolve(null), waitMs); });
  return Promise.race([settled(promise), expired]).finally(() => clearTimeout(timer));
}

class LayoutSync {
  constructor(plugin) {
    this.plugin = plugin; this.app = plugin.app;
    this.state = null; this.stateKey = ""; this.ownApply = 0; this.captureTimer = null; this.tabsTimer = null;
    this.tabsSavedAt = 0; this.tabsChanged = false; this.pendingTeam = false; this.blocked = ""; this.stopped = false;
    this.preloadWrapper = null; this.preloaded = null; this.ribbonWatch = null; this.lastSidebarKey = ""; this.pendingTabs = null;
  }
  get config() { return this.plugin.configSync; }
  get desktop() { try { return require("obsidian").Platform.isDesktopApp; } catch { return false; } }

  preload({ storeReady = null } = {}) {
    const ws = this.app?.workspace;
    if (this.preloadWrapper || !this.desktop || !ws || ws.layoutReady || typeof ws.readWorkspaceFile !== "function") return false;
    const original = ws.readWorkspaceFile, own = Object.hasOwn(ws, "readWorkspaceFile"), layoutSync = this;
    const wrapper = async function (...args) {
      layoutSync.endPreload();
      const layout = await original.apply(this, args);
      return layoutSync.mergeAtLoad(layout, storeReady);
    };
    ws.readWorkspaceFile = wrapper;
    this.preloadWrapper = { ws, wrapper, original, own };
    return true;
  }
  endPreload() {
    const entry = this.preloadWrapper;
    this.preloadWrapper = null;
    if (!entry || entry.ws.readWorkspaceFile !== entry.wrapper) return;
    if (entry.own) entry.ws.readWorkspaceFile = entry.original;
    else delete entry.ws.readWorkspaceFile;
  }
  async mergeAtLoad(layout, storeReady = null) {
    if (this.stopped || !isObject(layout) || !isObject(layout.left) || !isObject(layout.right)) return layout;
    let merged = layout, team = false, tabs = false;
    try {
      const verified = readVerifiedLayout(this.app);
      if (verified && !sameTeamLayout(layout, verified)) { merged = withTeamLayout(layout, verified); team = true; }
    } catch { merged = layout; }
    let closed = false;
    try {
      const right = sidebarTabs().withoutTabs(merged.right, sidebarTabs().closedTypes(sidebarTabs().readRecord(this.app)));
      if (JSON.stringify(right) !== JSON.stringify(merged.right)) { merged = { ...merged, right }; closed = true; }
    } catch { closed = false; }
    const newest = await withinWait(this.newestAccountTabs(storeReady), PRELOAD_WAIT_MS);
    if (newest && !this.stopped) {
      merged = { ...merged, main: newest.main };
      if (newest.active) merged.active = newest.active; else delete merged.active;
      this.markApplied(newest.at);
      tabs = true;
    }
    this.preloaded = { team, tabs };
    this.preloadClosedTabs = closed;
    if (team || tabs || closed) this.note("sync.layout-preloaded", { team, tabs, closed });
    return merged;
  }
  async newestAccountTabs(storeReady = null) {
    const { LOGIN, validateStateFile } = require("../../orbit-core/storage/account-state");
    const login = readStorage(this.app, LAYOUT_ACCOUNT_STORAGE_KEY);
    if (typeof login !== "string" || !LOGIN.test(login)) return null;
    await (typeof storeReady === "function" ? storeReady() : storeReady);
    const { deviceIdOf } = require("../../orbit-collab-core/account-state");
    const { place } = require("../../orbit-collab-core/store-layout");
    const adapter = this.app.vault?.adapter;
    if (typeof adapter?.list !== "function" || typeof adapter?.read !== "function") return null;
    const device = deviceIdOf(this.app), applied = this.appliedAt();
    const listing = await adapter.list(`${place("accounts")}/${login}`);
    const names = [];
    for (const path of listing?.files || []) {
      const name = String(path).split("/").pop(), owner = ACCOUNT_TABS_FILE.exec(name)?.[1];
      if (owner && owner !== device) names.push([path, name]);
    }
    const files = await Promise.all(names.map(([path, name]) => adapter.read(path).then(text => validateStateFile(JSON.parse(text), name, { requireLogin: true }), () => null).catch(() => null)));
    let best = null;
    for (const file of files) {
      const entry = file?.entries?.main;
      if (!Array.isArray(entry) || !isObject(entry[0]?.main) || !(entry[1] > applied) || (best && best.at >= entry[1])) continue;
      best = { value: entry[0], at: entry[1] };
    }
    if (!best) return null;
    const main = stripMain(best.value.main, path => Boolean(this.app.vault.getAbstractFileByPath?.(path)));
    return main ? { main, active: typeof best.value.active === "string" ? best.value.active : "", at: best.at } : null;
  }

  start() {
    this.startedAt = Date.now(); this.tabsSavedAt = 0; this.tabsChanged = false;
    this.endPreload();
    this.lastSidebarKey = this.currentKey();
    this.layoutRef = this.app.workspace.on("layout-change", () => this.onLayoutChange());
    this.onBlur = () => { if (this.tabsChanged) this.scheduleTabs(TABS_BLUR_SAVE_GAP_MS); };
    window.addEventListener("blur", this.onBlur);
    this.watchRibbon();
  }
  stop() {
    try { if (this.tabsChanged) this.saveTabs(this.state); } catch { this.tabsChanged = false; }
    this.stopped = true;
    this.endPreload();
    this.unwatchRibbon();
    if (this.layoutRef) this.app.workspace.offref(this.layoutRef);
    if (this.onBlur) window.removeEventListener("blur", this.onBlur);
    window.clearTimeout(this.captureTimer); window.clearTimeout(this.tabsTimer);
    this.captureTimer = null; this.tabsTimer = null;
    const state = this.state; this.state = null;
    if (state) void state.dispose();
  }
  watchRibbon() {
    const ribbon = this.app.workspace?.leftRibbon;
    if (this.ribbonWatch || !ribbon || typeof ribbon.onChange !== "function") return;
    const original = ribbon.onChange, own = Object.hasOwn(ribbon, "onChange"), layoutSync = this;
    const watched = function (byPerson, ...rest) {
      const result = original.call(this, byPerson, ...rest);
      if (byPerson) layoutSync.onLayoutChange();
      return result;
    };
    ribbon.onChange = watched;
    this.ribbonWatch = { ribbon, watched, original, own };
  }
  unwatchRibbon() {
    const entry = this.ribbonWatch;
    this.ribbonWatch = null;
    if (!entry || entry.ribbon.onChange !== entry.watched) return;
    if (entry.own) entry.ribbon.onChange = entry.original;
    else delete entry.ribbon.onChange;
  }

  async accountState() {
    const login = this.config?.login, { AccountState, deviceIdOf } = require("../../orbit-collab-core/account-state");
    if (!login) return null;
    const device = deviceIdOf(this.app), account = String(login).toLowerCase(), key = `${account}\0${device}`;
    if (this.state && this.stateKey === key) { await this.state.load(); return this.state; }
    if (this.state) void this.state.dispose();
    try { this.state = new AccountState(this.app, { login: account, namespace: "workspace", device }); } catch { this.state = null; return null; }
    this.stateKey = key;
    if (readStorage(this.app, LAYOUT_ACCOUNT_STORAGE_KEY) !== account) writeStorage(this.app, LAYOUT_ACCOUNT_STORAGE_KEY, account);
    await this.state.load();
    return this.state;
  }

  layoutPath() { return typeof this.config?.teamPath === "function" ? this.config.teamPath("layout.json") : LAYOUT_FILE; }
  currentLayout() { try { return this.app.workspace.getLayout(); } catch { return null; } }
  currentKey() { const sidebars = sidebarsOf(this.currentLayout()); return sidebars ? captureKey(sidebars) : ""; }
  syncPaused() { return this.plugin.engine?.state?.state === "paused"; }
  report(event, error) {
    try { this.plugin.log?.warn?.(event, { error: messageOf(error) }); } catch { return; }
  }
  note(event, data) {
    try { this.plugin.log?.info?.(event, data); } catch { return; }
  }
  onLayoutChange() {
    if (this.stopped || !this.desktop) return;
    this.captureDeferrals = 0;
    this.deferCapture(LAYOUT_CAPTURE_DELAY_MS);
  }
  deferCapture(wait) {
    if (!this.layoutRef || this.stopped) return;
    window.clearTimeout(this.captureTimer);
    this.captureTimer = window.setTimeout(() => { this.captureTimer = null; this.capture().catch(error => this.report("sync.layout-capture-failed", error)); }, wait);
  }
  captureWait() {
    if (!this.config?.ready || this.config.isReloading?.()) return LAYOUT_CAPTURE_DELAY_MS;
    return Math.max(0, (this.ownApply || 0) + OWN_APPLY_QUIET_MS - Date.now(), (this.startedAt || 0) + STARTUP_QUIET_MS - Date.now());
  }
  async capture() {
    if (this.stopped) return;
    const wait = this.captureWait();
    if (wait > 0) { if ((this.captureDeferrals = (this.captureDeferrals || 0) + 1) <= CAPTURE_DEFERRALS_MAX) this.deferCapture(wait); return; }
    const layout = this.currentLayout();
    if (!layout || this.syncPaused()) return;
    await this.captureTeam(layout);
    if (this.stopped || this.syncPaused()) return;
    const state = await this.accountState().catch(() => null);
    if (!state || this.stopped) return;
    this.tabsChanged = true;
    this.scheduleTabs(TABS_SAVE_INTERVAL_MS);
  }
  async captureTeam(layout) {
    const config = this.config, sidebars = sidebarsOf(layout);
    if (config.role !== "maintainer" || !config.sync || !sidebars || this.pendingTeam || hasGhostLeaf(sidebars)) return;
    sidebars.right = sidebarTabs().withoutTabs(sidebars.right, sidebarTabs().CLOSED_BY_DEFAULT);
    const key = captureKey(sidebars), file = this.layoutPath();
    let exists;
    try { exists = await this.app.vault.adapter.exists(file); } catch (error) { this.report("sync.layout-capture-failed", error); return; }
    if (exists && key === this.lastSidebarKey) return;
    let current = null;
    if (exists) {
      let raw;
      try { raw = await config.trustedJson(file); }
      catch (error) {
        config.problems?.set?.("layout", t("{path} could not be checked ({error}); the team layout is captured again at the next change.", { path: file, error: messageOf(error) }));
        return;
      }
      if (this.stopped || config.isReloading?.() || this.syncPaused()) return;
      current = validLayoutFile(raw);
      if (!current) { config.problems?.set?.("layout", t("{path} cannot be read or is invalid; the team layout is not captured until it is fixed.", { path: file })); return; }
    }
    config.problems?.delete?.("layout");
    if (!current || captureKey(current) !== key) {
      await config.serial(async () => {
        const span = this.plugin.log?.span?.("sync.layout-write");
        try { await config.writeJson(file, { schema: LAYOUT_SCHEMA, by: config.login, ...sidebars }); } finally { span?.end?.(); }
      });
      rememberVerifiedLayout(this.app, sidebars);
      this.plugin.engine?.touch();
    }
    this.lastSidebarKey = key;
  }
  scheduleTabs(gapMs) {
    if (this.stopped) return;
    const wait = this.tabsSavedAt + gapMs - Date.now();
    if (wait <= 0) { window.clearTimeout(this.tabsTimer); this.tabsTimer = null; this.saveTabs(this.state); }
    else if (!this.tabsTimer) this.tabsTimer = window.setTimeout(() => { this.tabsTimer = null; if (this.tabsChanged) this.saveTabs(this.state); }, wait);
  }
  saveTabs(state) {
    if (!state || state.disposed) return false;
    const layout = this.currentLayout();
    if (!layout) return false;
    this.tabsChanged = false;
    const main = stripMain(layout.main);
    if (!main || JSON.stringify(state.get("main")?.main ?? null) === JSON.stringify(main)) return false;
    this.tabsSavedAt = Date.now();
    try { state.set("main", { main, active: typeof layout.active === "string" ? layout.active : "" }); }
    catch (error) { this.report("sync.tabs-save-failed", error); return false; }
    this.markApplied(state.stamp("main"));
    return true;
  }
  appliedAt() { return Number(readStorage(this.app, TABS_APPLIED_STORAGE_KEY)) || 0; }
  markApplied(at) { writeStorage(this.app, TABS_APPLIED_STORAGE_KEY, String(at || 0)); }

  async startup() {
    if (this.stopped || !this.desktop) return;
    await this.refreshTeam();
    await this.refreshTabs();
  }
  async refreshTabs() {
    if (this.stopped || !this.desktop) return null;
    const state = await this.accountState().catch(() => null);
    if (!state || this.stopped) return null;
    const entry = state.entries("main").get("main");
    const newer = entry && entry.device !== state.device && entry.at > this.appliedAt() && isObject(entry.value?.main) ? entry : null;
    const main = newer ? stripMain(newer.value.main, path => Boolean(this.app.vault.getAbstractFileByPath?.(path))) : null;
    this.setPendingTabs(main ? { main, active: typeof newer.value.active === "string" ? newer.value.active : "", at: newer.at } : null);
    return this.pendingTabs;
  }
  setPendingTabs(tabs) {
    const before = this.pendingTabs?.at || 0;
    this.pendingTabs = tabs;
    if ((tabs?.at || 0) !== before) this.plugin.render?.();
  }
  async waitForCycle() {
    const engine = this.plugin.engine;
    for (let tries = 0; engine && tries < ENGINE_WAIT_TRIES && (engine.running || engine.busy?.()); tries++) {
      await settled(engine.running);
      await settled(engine.idle?.());
    }
  }
  async applyTabsNow() {
    if (this.stopped || !this.desktop) throw new Error("The team layout applies on desktop devices only.");
    await this.waitForCycle();
    if (this.app.dragManager?.draggable) throw new Error("A drag is in progress; apply the team layout when it ends.");
    if (this.config?.hasDrafts?.()) throw new Error("Unsaved text is open outside a note; save or close it, then open the tabs.");
    const tabs = this.pendingTabs || await this.refreshTabs();
    if (!tabs) throw new Error("Your other device has no newer tabs.");
    const ws = this.app.workspace;
    await settled(this.plugin.saveEditors?.());
    const next = { ...ws.getLayout(), main: clone(tabs.main) };
    if (tabs.active) next.active = tabs.active; else delete next.active;
    this.ownApply = Date.now();
    try { await ws.changeLayout(next); }
    finally { this.ownApply = Date.now(); this.lastSidebarKey = this.currentKey(); }
    this.markApplied(tabs.at);
    this.setPendingTabs(null);
    return true;
  }
  async teamChanged() { await this.refreshTeam(); }
  async refreshTeam() {
    if (this.stopped || !this.desktop || !this.config?.sync) return null;
    let raw;
    try { raw = await this.config.trustedJson(this.layoutPath()); } catch { return null; }
    if (this.stopped) return null;
    const team = validLayoutFile(raw);
    if (team) rememberVerifiedLayout(this.app, team);
    else if (raw === null && this.config.git) forgetVerifiedLayout(this.app);
    this.setPending(Boolean(team) && !sameTeamLayout(this.currentLayout(), team));
    return team;
  }
  setPending(pending) {
    if (pending === this.pendingTeam) return;
    this.pendingTeam = pending;
    this.plugin.render?.();
  }
  async applyTeamNow() {
    if (this.stopped || !this.desktop) throw new Error("The team layout applies on desktop devices only.");
    await this.waitForCycle();
    const block = reason => { this.blocked = reason; this.plugin.render?.(); throw new Error(reason); };
    if (this.app.dragManager?.draggable) block("A drag is in progress; apply the team layout when it ends.");
    if (this.config?.hasDrafts?.()) block("Unsaved text is open outside a note; save or close it, then apply the team layout.");
    const team = validLayoutFile(await settled(this.config?.trustedJson(this.layoutPath())));
    if (!team) block("There is no team layout yet.");
    rememberVerifiedLayout(this.app, team);
    await this.apply(team);
    await settled(sidebarTabs().applyDefaults(this.app));
    this.blocked = "";
    await this.refreshTeam();
    if (this.pendingTeam) block("The team layout could not be applied; Obsidian refused the layout change.");
    this.plugin.render?.();
    return true;
  }
  async apply(team) {
    const ws = this.app.workspace;
    if (typeof ws.changeLayout !== "function" || typeof ws.getLayout !== "function") return false;
    const current = ws.getLayout();
    if (sameTeamLayout(current, team)) return false;
    await settled(this.plugin.saveEditors?.());
    const next = withTeamLayout(current, team);
    this.ownApply = Date.now();
    try { await ws.changeLayout(next); return true; }
    catch (error) { this.report("sync.layout-apply-failed", error); return false; }
    finally { this.ownApply = Date.now(); this.lastSidebarKey = this.currentKey(); }
  }
}

module.exports = {
  LayoutSync,
  LAYOUT_SCHEMA,
  TABS_SAVE_INTERVAL_MS,
  TABS_BLUR_SAVE_GAP_MS,
  PRELOAD_WAIT_MS,
  VERIFIED_LAYOUT_STORAGE_KEY,
  LAYOUT_ACCOUNT_STORAGE_KEY,
  TABS_APPLIED_STORAGE_KEY,
  hasGhostLeaf,
  sidebarsOf,
  sameTeamLayout,
  withTeamLayout,
  mergeRibbon,
  captureKey,
  readVerifiedLayout,
  rememberVerifiedLayout,
};
