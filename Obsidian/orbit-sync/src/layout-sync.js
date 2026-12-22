"use strict";

const { t } = require("../../orbit-core/runtime/i18n");
const { AGENT_FOLDERS, TEAM_CONFIG } = require("../../orbit-collab-core/vault-paths");
const sidebarTabs = () => require("../../orbit-core/runtime/sidebar-tabs");
const isObj = v => Boolean(v) && typeof v === "object" && !Array.isArray(v);

const LAYOUT_FILE = `${AGENT_FOLDERS.tools[0].toLowerCase()}/${TEAM_CONFIG}/layout.json`;
const LAYOUT_SCHEMA = 1, LAYOUT_MAX_CHARS = 262144, TABS_MAX_CHARS = 30000, TABS_MAX_LEAVES = 40;
const LAYOUT_CAPTURE_DELAY_MS = 4000, OWN_APPLY_QUIET_MS = 6000, STARTUP_QUIET_MS = 8000, CAPTURE_DEFERRALS_MAX = 30;
const TABS_SAVE_INTERVAL_MS = 10 * 60000, TABS_BLUR_SAVE_GAP_MS = 2 * 60000, PRELOAD_WAIT_MS = 0, ENGINE_WAIT_TRIES = 120;
const TABS_APPLIED_STORAGE_KEY = "orbit-sync-workspace-applied", VERIFIED_LAYOUT_STORAGE_KEY = "orbit-sync-team-layout";
const LAYOUT_ACCOUNT_STORAGE_KEY = "orbit-sync-layout-account";
const SIDES = Object.freeze(["left", "right"]), VOLATILE = new Set(["file", "query", "searchQuery", "showSearch"]);
const CAPTURED_KEYS = ["id", "type", "direction", "width", "collapsed", "currentTab", "pinned", "group"];
const ACCOUNT_TABS_FILE = /^workspace--([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\.json$/;
const RIBBON_ALIASES = Object.freeze({
  "orbit-notify:Orbit 通知": "orbit-notify:Orbit Notify",
  "orbit-notify:Orbit notifications": "orbit-notify:Orbit Notify",
  "orbit-board:打开 Orbit 看板": "orbit-board:Orbit Board",
  "orbit-board:Open Orbit Board": "orbit-board:Orbit Board",
});

const clone = v => JSON.parse(JSON.stringify(v));
const msgOf = e => String(e?.message || e || "Error");
const settled = p => Promise.resolve(p).catch(() => null);
const canonical = v => (Array.isArray(v) ? v.map(canonical) : isObj(v) ? Object.fromEntries(Object.keys(v).sort().map(k => [k, canonical(v[k])])) : v);
const dropVolatile = s => Object.fromEntries(Object.entries(s).filter(([k]) => !VOLATILE.has(k)));
const ribbonOf = l => (isObj(l?.["left-ribbon"]?.hiddenItems) ? l["left-ribbon"].hiddenItems : null);
const ribbonKey = id => (Object.hasOwn(RIBBON_ALIASES, id) ? RIBBON_ALIASES[id] : id);
const flushDispose = st => { if (st) void Promise.resolve(st.flush?.()).catch(() => {}).finally(() => st.dispose?.()); };

function projectNode(n, keys, governed) {
  if (!isObj(n)) return null;
  const out = {};
  for (const k of keys) if (n[k] !== undefined) out[k] = n[k];
  if (Array.isArray(n.children)) out.children = n.children.map(c => projectNode(c, keys, governed)).filter(Boolean);
  if (isObj(n.state)) {
    const inner = isObj(n.state.state) ? dropVolatile(n.state.state) : null;
    out.state = governed ? { type: n.state.type ?? null, state: inner } : { ...n.state, ...(inner ? { state: inner } : {}) };
  }
  return out;
}

function withoutReplacedIds(r) {
  if (!isObj(r)) return r;
  const ids = Object.keys(r), cur = new Set(ids.filter(id => ribbonKey(id) === id));
  return Object.fromEntries(ids.filter(id => ribbonKey(id) === id || !cur.has(ribbonKey(id))).map(id => [id, r[id]]));
}

function sidebarsOf(layout) {
  if (!isObj(layout) || !isObj(layout.left) || !isObj(layout.right)) return null;
  const out = { left: projectNode(layout.left, CAPTURED_KEYS, false), right: projectNode(layout.right, CAPTURED_KEYS, false) };
  if (isObj(layout["left-ribbon"])) {
    out["left-ribbon"] = clone(layout["left-ribbon"]);
    if (isObj(out["left-ribbon"].hiddenItems)) out["left-ribbon"].hiddenItems = withoutReplacedIds(out["left-ribbon"].hiddenItems);
  }
  return out;
}

const structureKey = (n, side = "") => JSON.stringify(canonical(projectNode(
  side === "right" ? sidebarTabs().withoutTabs(n, sidebarTabs().DEVICE_TABS) : n,
  ["type", "direction"], true,
)));

function canonicalRibbon(r) {
  const out = new Map();
  if (!isObj(r)) return {};
  for (const id of Object.keys(r)) {
    const k = ribbonKey(id);
    if (id === k) out.delete(k);
    else if (out.has(k)) continue;
    out.set(k, r[id] === true);
  }
  return Object.fromEntries(out);
}

function sameTeamLayout(layout, team) {
  if (!isObj(team)) return true;
  for (const side of SIDES) if (isObj(team[side]) && structureKey(layout?.[side], side) !== structureKey(team[side], side)) return false;
  const tr = ribbonOf(team);
  if (!tr) return true;
  const dev = canonicalRibbon(ribbonOf(layout)), listed = canonicalRibbon(tr);
  const pick = (a, b) => Object.keys(a).filter(id => Object.hasOwn(b, id)).map(id => [id, a[id] === true]);
  return JSON.stringify(pick(dev, listed)) === JSON.stringify(pick(listed, dev));
}

function captureKey(layout) {
  const r = withoutReplacedIds(ribbonOf(layout));
  return JSON.stringify([structureKey(layout?.left, "left"), structureKey(layout?.right, "right"), r ? Object.keys(r).map(id => [id, r[id] === true]) : null]);
}

function mergeRibbon(device, team) {
  const devIds = isObj(device) ? Object.keys(device) : [], listed = canonicalRibbon(team), teamIds = Object.keys(listed), realOf = new Map();
  for (const id of devIds) { const k = ribbonKey(id); if (!realOf.has(k) || id === k) realOf.set(k, id); }
  const shared = teamIds.filter(k => realOf.has(k)), order = [];
  let next = 0, lastSlot = -1;
  for (const id of devIds) {
    const k = ribbonKey(id);
    if (!Object.hasOwn(listed, k)) { order.push([id, device[id] === true]); continue; }
    if (realOf.get(k) !== id) { order.push([id, listed[k]]); continue; }
    const s = shared[next++];
    order.push([realOf.get(s), listed[s]]);
    lastSlot = order.length - 1;
  }
  order.splice(lastSlot + 1, 0, ...teamIds.filter(k => !realOf.has(k)).map(k => [k, listed[k]]));
  return Object.fromEntries(order);
}

function walkTree(n, fn) {
  if (!isObj(n) || fn(n) === false) return;
  for (const c of Array.isArray(n.children) ? n.children : []) walkTree(c, fn);
}

function keepOwnSizes(sidebar, own) {
  const sizes = new Map();
  walkTree(own, n => { if (typeof n.id === "string" && n.dimension !== undefined) sizes.set(n.id, n.dimension); });
  walkTree(sidebar, n => { delete n.dimension; if (typeof n.id === "string" && sizes.has(n.id)) n.dimension = sizes.get(n.id); });
  return sidebar;
}

function mergeDeviceTabs(teamSide, ownSide) {
  if (!isObj(teamSide)) return teamSide;
  const types = sidebarTabs().DEVICE_TABS, drop = new Set(types), next = sidebarTabs().withoutTabs(teamSide, types);
  const groupsOf = root => { const out = []; walkTree(root, n => { if (n.type === "tabs") { out.push(n); return false; } }); return out; };
  const nextGroups = groupsOf(next);
  if (!nextGroups.length) return next;
  groupsOf(ownSide).forEach((group, idx) => {
    const slot = nextGroups[Math.min(idx, nextGroups.length - 1)];
    for (const c of Array.isArray(group.children) ? group.children : []) {
      if (c?.type === "leaf" && drop.has(c.state?.type)) slot.children = [...(slot.children || []), clone(c)];
    }
  });
  return next;
}

function withTeamLayout(layout, team) {
  const base = isObj(layout) ? layout : {}, next = { ...base };
  for (const side of SIDES) {
    if (!isObj(team?.[side]) || structureKey(base[side], side) === structureKey(team[side], side)) continue;
    const own = isObj(base[side]) ? base[side] : {};
    const sidebar = keepOwnSizes(side === "right" ? mergeDeviceTabs(clone(team[side]), own) : clone(team[side]), own);
    if (own.width !== undefined) sidebar.width = own.width;
    if (own.collapsed !== undefined) sidebar.collapsed = own.collapsed;
    else delete sidebar.collapsed;
    next[side] = sidebar;
  }
  const tr = ribbonOf(team);
  if (tr) next["left-ribbon"] = { ...(isObj(base["left-ribbon"]) ? base["left-ribbon"] : {}), hiddenItems: mergeRibbon(ribbonOf(base), tr) };
  return next;
}

function validLayoutFile(v) {
  const tree = n => isObj(n) && typeof n.type === "string" && (n.children === undefined || (Array.isArray(n.children) && n.children.every(tree)));
  if (!isObj(v) || v.schema !== LAYOUT_SCHEMA || !tree(v.left) || !tree(v.right) || JSON.stringify(v).length > LAYOUT_MAX_CHARS) return null;
  return { left: v.left, right: v.right, ...(isObj(v["left-ribbon"]) ? { "left-ribbon": v["left-ribbon"] } : {}) };
}

function stripMain(main, exists = null) {
  let leaves = 0;
  const walk = n => {
    if (!isObj(n)) return null;
    if (n.type === "leaf") {
      const st = isObj(n.state) ? n.state : {}, inner = isObj(st.state) ? st.state : {};
      if (typeof st.type !== "string" || ++leaves > TABS_MAX_LEAVES) return null;
      if (inner.file !== undefined && (typeof inner.file !== "string" || (exists && !exists(inner.file)))) return null;
      const kept = Object.fromEntries(["file", "mode", "source"].filter(k => inner[k] !== undefined).map(k => [k, inner[k]]));
      return { id: n.id, type: "leaf", ...(n.pinned ? { pinned: true } : {}), state: { type: st.type, state: kept } };
    }
    const children = (Array.isArray(n.children) ? n.children : []).map(walk).filter(Boolean);
    if (!children.length) return null;
    const out = { id: n.id, type: n.type, children };
    for (const k of ["direction", "dimension", "currentTab", "stacked"]) if (n[k] !== undefined) out[k] = n[k];
    if (typeof out.currentTab === "number" && out.currentTab >= children.length) out.currentTab = 0;
    return out;
  };
  const v = walk(main);
  return v && JSON.stringify(v).length <= TABS_MAX_CHARS ? v : null;
}

function hasGhostLeaf(s) {
  const visit = n => isObj(n) && (n.state?.icon === "lucide-ghost" || n.state?.icon === "ghost" || (Array.isArray(n.children) && n.children.some(visit)));
  return Boolean(visit(s?.left) || visit(s?.right));
}

const readStorage = (app, k) => { try { return typeof app?.loadLocalStorage === "function" ? app.loadLocalStorage(k) : null; } catch { return null; } };
const writeStorage = (app, k, v) => { try { if (typeof app?.saveLocalStorage === "function") app.saveLocalStorage(k, v); } catch {} };

function verifiedRecord(app) {
  let v = readStorage(app, VERIFIED_LAYOUT_STORAGE_KEY);
  if (typeof v === "string") { try { v = JSON.parse(v); } catch { return null; } }
  const layout = isObj(v) && v.v === 1 && isObj(v.layout) ? validLayoutFile({ ...v.layout, schema: LAYOUT_SCHEMA }) : null;
  return layout ? { layout, source: typeof v.source === "string" ? v.source : null } : null;
}

const readVerifiedLayout = app => verifiedRecord(app)?.layout || null;

function rememberVerifiedLayout(app, team, source = null) {
  const layout = isObj(team) ? validLayoutFile({ ...team, schema: LAYOUT_SCHEMA }) : null;
  if (!layout) return false;
  const known = verifiedRecord(app);
  if (known && known.source === source && JSON.stringify(canonical(known.layout)) === JSON.stringify(canonical(layout))) return false;
  writeStorage(app, VERIFIED_LAYOUT_STORAGE_KEY, { v: 1, at: Date.now(), layout, source });
  return true;
}

function withinWait(promise, ms) {
  let timer = null;
  return Promise.race([settled(promise), new Promise(r => { timer = setTimeout(() => r(null), ms); })]).finally(() => clearTimeout(timer));
}

class LayoutSync {
  constructor(plugin) {
    Object.assign(this, {
      plugin, app: plugin.app, state: null, stateKey: "", ownApply: 0, captureTimer: null, tabsTimer: null,
      tabsSavedAt: 0, tabsChanged: false, pendingTeam: false, blocked: "", stopped: false,
      preloadWrapper: null, preloaded: null, ribbonWatch: null, lastSidebarKey: "", pendingTabs: null,
    });
  }
  get config() { return this.plugin.configSync; }
  get desktop() { try { return require("obsidian").Platform.isDesktopApp; } catch { return false; } }
  wrap(slot, target, prop, make) {
    const original = target[prop], own = Object.hasOwn(target, prop);
    const wrapper = make(original);
    target[prop] = wrapper;
    this[slot] = { target, prop, wrapper, original, own };
  }
  unwrap(slot) {
    const e = this[slot];
    this[slot] = null;
    if (!e || e.target[e.prop] !== e.wrapper) return;
    if (e.own) e.target[e.prop] = e.original;
    else delete e.target[e.prop];
  }
  preload({ storeReady = null } = {}) {
    const ws = this.app?.workspace;
    if (this.preloadWrapper || !this.desktop || !ws || ws.layoutReady || typeof ws.readWorkspaceFile !== "function") return false;
    const self = this;
    this.wrap("preloadWrapper", ws, "readWorkspaceFile", orig => async function (...args) {
      self.unwrap("preloadWrapper");
      return self.mergeAtLoad(await orig.apply(this, args), storeReady);
    });
    return true;
  }
  endPreload() { this.unwrap("preloadWrapper"); }
  extractTabs(val, at) {
    if (!isObj(val?.main) || at <= this.appliedAt()) return null;
    const main = stripMain(val.main, p => Boolean(this.app.vault.getAbstractFileByPath?.(p)));
    return main ? { main, active: typeof val.active === "string" ? val.active : "", at } : null;
  }
  savedSidebars(layout) {
    const known = verifiedRecord(this.app);
    if (!layout || !known || sameTeamLayout(layout, known.layout)) return null;
    const role = this.config?.role, source = known.source ?? (role === "maintainer" ? this.config.login : "");
    if (!source || role === "member" || (this.config?.login && this.config.login !== source)) return known.layout;
    this.resumeCapture = { source, key: captureKey(known.layout) };
    return null;
  }
  async mergeAtLoad(layout, storeReady = null) {
    if (this.stopped || !isObj(layout) || !isObj(layout.left) || !isObj(layout.right)) return layout;
    let merged = layout, team = false, tabs = false, closed = false;
    try { const v = this.savedSidebars(layout); if (v) { merged = withTeamLayout(layout, v); team = true; } } catch {}
    try {
      const right = sidebarTabs().withoutTabs(merged.right, sidebarTabs().closedTypes(sidebarTabs().readRecord(this.app)));
      if (JSON.stringify(right) !== JSON.stringify(merged.right)) { merged = { ...merged, right }; closed = true; }
    } catch {}
    const newest = await withinWait(this.newestAccountTabs(storeReady), PRELOAD_WAIT_MS);
    if (newest && !this.stopped) {
      merged = { ...merged, main: newest.main };
      if (newest.active) merged.active = newest.active;
      else delete merged.active;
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
    const { deviceIdOf } = require("../../orbit-collab-core/account-state"), { place } = require("../../orbit-collab-core/store-layout");
    const adapter = this.app.vault?.adapter;
    if (typeof adapter?.list !== "function" || typeof adapter?.read !== "function") return null;
    const device = deviceIdOf(this.app), applied = this.appliedAt();
    const names = ((await adapter.list(`${place("accounts")}/${login}`))?.files || []).map(p => [p, String(p).split("/").pop()])
      .filter(([, n]) => { const owner = ACCOUNT_TABS_FILE.exec(n)?.[1]; return owner && owner !== device; });
    const files = await Promise.all(names.map(([p, n]) => adapter.read(p).then(t => validateStateFile(JSON.parse(t), n, { requireLogin: true }), () => null).catch(() => null)));
    let best = null;
    for (const f of files) {
      const e = f?.entries?.main;
      if (Array.isArray(e) && isObj(e[0]?.main) && e[1] > applied && (!best || best.at < e[1])) best = { value: e[0], at: e[1] };
    }
    return best ? this.extractTabs(best.value, best.at) : null;
  }
  start() {
    this.startedAt = Date.now();
    this.tabsSavedAt = 0;
    this.tabsChanged = false;
    this.endPreload();
    if (!this.preloaded) this.savedSidebars(this.currentLayout());
    this.lastSidebarKey = this.currentKey();
    this.layoutRef = this.app.workspace.on("layout-change", () => this.onLayoutChange());
    this.offQuit = require("../../orbit-core/runtime/quit").onQuit(this.app, () => this.flushTabs());
    this.onBlur = () => { if (this.tabsChanged) this.scheduleTabs(TABS_BLUR_SAVE_GAP_MS); };
    window.addEventListener("blur", this.onBlur);
    const ribbon = this.app.workspace?.leftRibbon, self = this;
    if (!this.ribbonWatch && typeof ribbon?.onChange === "function") {
      this.wrap("ribbonWatch", ribbon, "onChange", orig => function (byPerson, ...rest) {
        const r = orig.call(this, byPerson, ...rest);
        if (byPerson) self.onLayoutChange();
        return r;
      });
    }
  }
  stop() {
    try { if (this.tabsChanged) this.saveTabs(this.state); } catch { this.tabsChanged = false; }
    this.stopped = true;
    this.offQuit?.();
    this.endPreload();
    this.unwrap("ribbonWatch");
    if (this.layoutRef) this.app.workspace.offref(this.layoutRef);
    if (this.onBlur) window.removeEventListener("blur", this.onBlur);
    window.clearTimeout(this.captureTimer);
    window.clearTimeout(this.tabsTimer);
    this.captureTimer = this.tabsTimer = null;
    const state = this.state;
    this.state = null;
    flushDispose(state);
  }
  async accountState() {
    const login = this.config?.login;
    if (!login) return null;
    const { AccountState, deviceIdOf } = require("../../orbit-collab-core/account-state");
    const device = deviceIdOf(this.app), account = String(login).toLowerCase(), key = `${account}\0${device}`;
    if (this.state && this.stateKey === key) { await this.state.load(); return this.state; }
    flushDispose(this.state);
    try { this.state = new AccountState(this.app, { login: account, namespace: "workspace", device }); } catch { this.state = null; return null; }
    this.stateKey = key;
    if (readStorage(this.app, LAYOUT_ACCOUNT_STORAGE_KEY) !== account) writeStorage(this.app, LAYOUT_ACCOUNT_STORAGE_KEY, account);
    await this.state.load();
    return this.state;
  }
  layoutPath() { return typeof this.config?.teamPath === "function" ? this.config.teamPath("layout.json") : LAYOUT_FILE; }
  currentLayout() { try { return this.app.workspace.getLayout(); } catch { return null; } }
  currentKey() { const s = sidebarsOf(this.currentLayout()); return s ? captureKey(s) : ""; }
  syncPaused() { return this.plugin.engine?.state?.state === "paused"; }
  report(e, err) { try { this.plugin.log?.warn?.(e, { error: msgOf(err) }); } catch {} }
  note(e, data) { try { this.plugin.log?.info?.(e, data); } catch {} }
  onLayoutChange() {
    if (this.stopped || !this.desktop) return;
    this.captureAccount = this.config?.login;
    this.captureDeferrals = 0;
    this.deferCapture(LAYOUT_CAPTURE_DELAY_MS);
  }
  flushTabs() {
    const account = this.captureAccount || (this.tabsChanged && this.state?.login);
    const current = () => !this.stopped && account === this.config?.login && !this.syncPaused() && !this.captureWait();
    if (!account || !current()) return null;
    return this.accountState().then(state => {
      if (current() && this.saveTabs(state)) return state.flush();
    }).catch(e => this.report("sync.tabs-save-failed", e));
  }
  deferCapture(wait) {
    if (!this.layoutRef || this.stopped) return;
    window.clearTimeout(this.captureTimer);
    this.captureTimer = window.setTimeout(() => {
      this.captureTimer = null;
      this.capture().catch(e => this.report("sync.layout-capture-failed", e));
    }, wait);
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
    if (this.config?.role === "maintainer") await this.config.serial(() => this.captureTeam(layout));
    if (this.stopped || this.syncPaused() || !(await this.accountState().catch(() => null)) || this.stopped) return;
    this.tabsChanged = true;
    this.scheduleTabs(TABS_SAVE_INTERVAL_MS);
  }
  async captureTeam(layout) {
    const config = this.config, sidebars = sidebarsOf(layout);
    if (this.stopped || config.role !== "maintainer" || !config.sync || !sidebars || this.pendingTeam || hasGhostLeaf(sidebars)) return;
    sidebars.right = sidebarTabs().withoutTabs(sidebars.right, sidebarTabs().DEVICE_TABS);
    const key = captureKey(sidebars), file = this.layoutPath();
    let exists;
    try { exists = await this.app.vault.adapter.exists(file); } catch (e) { this.report("sync.layout-capture-failed", e); return; }
    if (exists && key === this.lastSidebarKey && !this.resumeCapture) return;
    let cur = null;
    if (exists) {
      let raw;
      try { raw = await config.trustedJson(file); }
      catch (e) { config.problems?.set?.("layout", t("{path} could not be checked ({error}); the team layout is captured again at the next change.", { path: file, error: msgOf(e) })); return; }
      if (this.stopped || this.pendingTeam || config.role !== "maintainer" || config.isReloading?.() || this.syncPaused()) return;
      cur = validLayoutFile(raw);
      if (!cur) { config.problems?.set?.("layout", t("{path} cannot be read or is invalid; the team layout is not captured until it is fixed.", { path: file })); return; }
    }
    config.problems?.delete?.("layout");
    if (this.resumeCapture && (!cur || this.resumeCapture.source !== config.login || captureKey(cur) !== this.resumeCapture.key)) {
      await this.refreshTeam();
      return;
    }
    if (!cur || captureKey(cur) !== key) {
      const span = this.plugin.log?.span?.("sync.layout-write");
      try { await config.writeJson(file, { schema: LAYOUT_SCHEMA, by: config.login, ...sidebars }); }
      finally { span?.end?.(); }
      this.plugin.engine?.touch();
    }
    rememberVerifiedLayout(this.app, sidebars, config.login);
    this.resumeCapture = null;
    this.lastSidebarKey = key;
  }
  scheduleTabs(gapMs) {
    if (this.stopped) return;
    const wait = this.tabsSavedAt + gapMs - Date.now();
    if (wait <= 0) { window.clearTimeout(this.tabsTimer); this.tabsTimer = null; this.saveTabs(this.state); }
    else if (!this.tabsTimer) this.tabsTimer = window.setTimeout(() => { this.tabsTimer = null; if (this.tabsChanged) this.saveTabs(this.state); }, wait);
  }
  saveTabs(state) {
    if (!state || state.disposed || (state.login && state.login !== this.config?.login?.toLowerCase())) return false;
    const layout = this.currentLayout();
    if (!layout) return false;
    this.tabsChanged = false;
    this.captureAccount = null;
    const main = stripMain(layout.main);
    if (!main || JSON.stringify(state.get("main")?.main ?? null) === JSON.stringify(main)) return false;
    this.tabsSavedAt = Date.now();
    try { state.set("main", { main, active: typeof layout.active === "string" ? layout.active : "" }); }
    catch (e) { this.report("sync.tabs-save-failed", e); return false; }
    this.markApplied(state.stamp("main"));
    return true;
  }
  appliedAt() { return Number(readStorage(this.app, TABS_APPLIED_STORAGE_KEY)) || 0; }
  markApplied(at) { writeStorage(this.app, TABS_APPLIED_STORAGE_KEY, String(at || 0)); }
  async startup() { if (!this.stopped && this.desktop) { await this.refreshTeam(); await this.refreshTabs(); } }
  async refreshTabs() {
    if (this.stopped || !this.desktop) return null;
    const state = await this.accountState().catch(() => null);
    if (!state || this.stopped) return null;
    const e = state.entries("main").get("main");
    const next = e && e.device !== state.device ? this.extractTabs(e.value, e.at) : null;
    const changed = (next?.at || 0) !== (this.pendingTabs?.at || 0);
    this.pendingTabs = next;
    if (changed) this.plugin.render?.();
    return this.pendingTabs;
  }
  async waitForCycle() {
    const eng = this.plugin.engine;
    for (let i = 0; eng && i < ENGINE_WAIT_TRIES && (eng.running || eng.busy?.()); i++) {
      await settled(eng.running);
      await settled(eng.idle?.());
    }
  }
  async checkApply(draftMsg, fail) {
    if (this.stopped || !this.desktop) throw new Error("The team layout applies on desktop devices only.");
    await this.waitForCycle();
    if (this.app.dragManager?.draggable) fail("A drag is in progress; apply the team layout when it ends.");
    if (this.config?.hasDrafts?.()) fail(draftMsg);
  }
  async _changeLayout(next) {
    await settled(this.plugin.saveEditors?.());
    this.ownApply = Date.now();
    try { await this.app.workspace.changeLayout(next); }
    finally { this.ownApply = Date.now(); this.lastSidebarKey = this.currentKey(); }
  }
  async applyTabsNow() {
    await this.checkApply("Unsaved text is open outside a note; save or close it, then open the tabs.", msg => { throw new Error(msg); });
    const tabs = this.pendingTabs || await this.refreshTabs();
    if (!tabs) throw new Error("Your other device has no newer tabs.");
    const next = { ...this.app.workspace.getLayout(), main: clone(tabs.main) };
    if (tabs.active) next.active = tabs.active;
    else delete next.active;
    await this._changeLayout(next);
    this.markApplied(tabs.at);
    this.pendingTabs = null;
    this.plugin.render?.();
    return true;
  }
  async teamChanged() { await this.refreshTeam(); }
  async refreshTeam() {
    if (this.stopped || !this.desktop || !this.config?.sync) return null;
    let raw;
    try { raw = await this.config.trustedJson(this.layoutPath()); } catch { return null; }
    if (this.stopped) return null;
    const team = validLayoutFile(raw), source = this.config.role === "maintainer" ? this.config.login : "";
    const differs = Boolean(team) && !sameTeamLayout(this.currentLayout(), team);
    const resume = differs && source && this.resumeCapture?.source === source && this.resumeCapture.key === captureKey(team);
    const pending = differs && !resume;
    if (team) rememberVerifiedLayout(this.app, team, pending ? "" : source);
    else if (raw === null && this.config.git && readStorage(this.app, VERIFIED_LAYOUT_STORAGE_KEY) !== null) writeStorage(this.app, VERIFIED_LAYOUT_STORAGE_KEY, null);
    if (resume) this.onLayoutChange();
    else this.resumeCapture = null;
    if (pending !== this.pendingTeam) { this.pendingTeam = pending; this.plugin.render?.(); }
    return team;
  }
  async applyTeamNow() {
    const block = reason => { this.blocked = reason; this.plugin.render?.(); throw new Error(reason); };
    await this.checkApply("Unsaved text is open outside a note; save or close it, then apply the team layout.", block);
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
    const cur = ws.getLayout();
    if (sameTeamLayout(cur, team)) return false;
    const next = withTeamLayout(cur, team);
    if (next.left === cur.left && next.right === cur.right && isObj(ws.leftRibbon?.hiddenItems) && ribbonOf(next)) {
      ws.leftRibbon.hiddenItems = clone(ribbonOf(next));
      this.lastSidebarKey = this.currentKey();
      return true;
    }
    try { await this._changeLayout(next); return true; }
    catch (e) { this.report("sync.layout-apply-failed", e); return false; }
  }
}

module.exports = {
  LayoutSync, LAYOUT_SCHEMA, TABS_SAVE_INTERVAL_MS, TABS_BLUR_SAVE_GAP_MS, PRELOAD_WAIT_MS,
  VERIFIED_LAYOUT_STORAGE_KEY, LAYOUT_ACCOUNT_STORAGE_KEY, TABS_APPLIED_STORAGE_KEY,
  hasGhostLeaf, sidebarsOf, sameTeamLayout, withTeamLayout, mergeRibbon, captureKey,
  readVerifiedLayout, rememberVerifiedLayout,
};
