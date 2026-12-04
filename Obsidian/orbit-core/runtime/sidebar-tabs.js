"use strict";

const SIDEBAR_TABS_KEY = "orbit-sidebar-tabs";
const SIDEBAR_TABS_FORMAT = 1;
const CLOSED_BY_DEFAULT = Object.freeze(["backlink", "outgoing-link", "outline", "footnotes", "tag"]);
const DEFAULT_RIGHT_TABS = Object.freeze(["orbit-notify-inbox", "orbit-comments-sidebar"]);
const DEVICE_TABS = Object.freeze([...CLOSED_BY_DEFAULT, ...DEFAULT_RIGHT_TABS]);
const STARTUP_GUARD_MS = 5000;
const REGISTRY_KEY = Symbol.for("orbit.sidebarTabs.v1");

const isObject = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const names = value => (Array.isArray(value) ? [...new Set(value.filter(item => typeof item === "string" && item))] : []);
const emptyRecord = () => ({ v: SIDEBAR_TABS_FORMAT, seeded: [], kept: [] });

function readRecord(app) {
  let value = null;
  try { value = typeof app?.loadLocalStorage === "function" ? app.loadLocalStorage(SIDEBAR_TABS_KEY) : null; } catch { value = null; }
  if (typeof value === "string") { try { value = JSON.parse(value); } catch { value = null; } }
  if (!isObject(value) || value.v !== SIDEBAR_TABS_FORMAT) return emptyRecord();
  return { v: SIDEBAR_TABS_FORMAT, seeded: names(value.seeded), kept: names(value.kept) };
}

function writeRecord(app, record) {
  const next = { v: SIDEBAR_TABS_FORMAT, seeded: names(record?.seeded), kept: names(record?.kept) };
  try { if (typeof app?.saveLocalStorage === "function") app.saveLocalStorage(SIDEBAR_TABS_KEY, next); } catch { return null; }
  return next;
}

function closedTypes(record, closed = CLOSED_BY_DEFAULT) {
  const kept = new Set(names(record?.kept));
  return closed.filter(type => !kept.has(type));
}

function refusesSideLeaf(type, side, options, record, closed = CLOSED_BY_DEFAULT) {
  if (side !== "right" || !closedTypes(record, closed).includes(type)) return false;
  const { active = false, reveal = true, state } = isObject(options) ? options : {};
  return !active && reveal === false && state === undefined;
}

function keptAfterActive(record, type, inRight, closed = CLOSED_BY_DEFAULT) {
  const kept = names(record?.kept);
  return inRight && closed.includes(type) && !kept.includes(type) ? [...kept, type] : kept;
}

function keptAfterLayout(record, rightTypes) {
  const present = new Set(rightTypes);
  return names(record?.kept).filter(type => present.has(type));
}

function seedDecision(type, record, presentTypes) {
  if (names(record?.seeded).includes(type)) return "done";
  return presentTypes.includes(type) ? "mark" : "add";
}

function leafType(node) {
  return isObject(node) && node.type === "leaf" && isObject(node.state) && typeof node.state.type === "string" ? node.state.type : null;
}

function withoutTabs(node, types) {
  if (!isObject(node)) return node;
  const drop = new Set(types);
  const walk = item => {
    if (!isObject(item)) return item;
    if (!Array.isArray(item.children)) return { ...item };
    const children = item.children.filter(child => !drop.has(leafType(child))).map(walk);
    const out = { ...item, children };
    if (typeof out.currentTab === "number" && out.currentTab >= children.length) out.currentTab = Math.max(0, children.length - 1);
    return out;
  };
  return walk(node);
}

function tabsOf(node, types) {
  const wanted = new Set(types), found = [];
  const walk = item => {
    if (!isObject(item)) return;
    if (wanted.has(leafType(item))) found.push(item);
    for (const child of Array.isArray(item.children) ? item.children : []) walk(child);
  };
  walk(node);
  return found;
}

function firstTabs(node) {
  if (!isObject(node)) return null;
  if (node.type === "tabs") return node;
  for (const child of Array.isArray(node.children) ? node.children : []) { const found = firstTabs(child); if (found) return found; }
  return null;
}

function withDeviceTabs(teamSide, ownSide, types = DEVICE_TABS) {
  if (!isObject(teamSide)) return teamSide;
  const next = withoutTabs(teamSide, types), own = tabsOf(ownSide, types);
  if (!own.length) return next;
  const group = firstTabs(next);
  if (!group) return next;
  group.children = [...group.children, ...own.map(leaf => JSON.parse(JSON.stringify(leaf)))];
  return next;
}

function registry() {
  const existing = globalThis[REGISTRY_KEY];
  if (existing && existing.apps instanceof WeakMap) return existing;
  const created = { apps: new WeakMap() };
  globalThis[REGISTRY_KEY] = created;
  return created;
}

function appState(app) {
  const apps = registry().apps;
  if (!apps.has(app)) apps.set(app, { guard: null, guardTimer: null, settled: false, watching: false });
  return apps.get(app);
}

function rightLeaves(app) {
  const split = app?.workspace?.rightSplit, leaves = [];
  const walk = item => {
    if (!item) return;
    if (typeof item.getViewState === "function" && !Array.isArray(item.children)) { leaves.push(item); return; }
    for (const child of Array.isArray(item.children) ? item.children : []) walk(child);
  };
  walk(split);
  return leaves;
}

function typeOfLeaf(leaf) {
  try { return leaf?.getViewState?.()?.type || leaf?.view?.getViewType?.() || ""; } catch { return ""; }
}

function inRight(app, leaf) {
  return rightLeaves(app).includes(leaf);
}

function releaseGuard(app) {
  const state = appState(app), entry = state.guard;
  clearTimeout(state.guardTimer);
  state.guard = null; state.guardTimer = null;
  if (!entry || entry.ws.ensureSideLeaf !== entry.wrapper) return;
  if (entry.own) entry.ws.ensureSideLeaf = entry.original;
  else delete entry.ws.ensureSideLeaf;
}

function guardStartup(app) {
  const ws = app?.workspace, state = appState(app);
  if (!ws || ws.layoutReady || state.guard || typeof ws.ensureSideLeaf !== "function") return false;
  const original = ws.ensureSideLeaf, own = Object.hasOwn(ws, "ensureSideLeaf");
  const wrapper = function (type, side, options, ...rest) {
    if (refusesSideLeaf(type, side, options, readRecord(app))) return Promise.resolve(null);
    return original.call(this, type, side, options, ...rest);
  };
  ws.ensureSideLeaf = wrapper;
  state.guard = { ws, wrapper, original, own };
  return true;
}

function closeReAdded(app) {
  const closed = closedTypes(readRecord(app));
  let count = 0;
  for (const leaf of rightLeaves(app)) {
    if (!closed.includes(typeOfLeaf(leaf))) continue;
    try { leaf.detach(); count += 1; } catch { continue; }
  }
  return count;
}

function settleStartup(app) {
  const state = appState(app);
  if (state.settled) return false;
  state.settled = true;
  closeReAdded(app);
  state.watching = true;
  state.guardTimer = setTimeout(() => { releaseGuard(app); closeReAdded(app); }, STARTUP_GUARD_MS);
  return true;
}

async function seedDefaultTab(app, type) {
  const ws = app?.workspace;
  if (!ws || !type) return false;
  const decision = seedDecision(type, readRecord(app), rightLeaves(app).map(typeOfLeaf).concat((ws.getLeavesOfType?.(type) || []).map(() => type)));
  if (decision === "done") return false;
  if (decision === "add") {
    if (typeof ws.ensureSideLeaf === "function") await ws.ensureSideLeaf(type, "right", { reveal: false, active: false });
    else await ws.getRightLeaf?.(false)?.setViewState?.({ type, active: false });
  }
  const latest = readRecord(app);
  writeRecord(app, { ...latest, seeded: [...latest.seeded, type] });
  return decision === "add";
}

function noteActiveLeaf(app, leaf) {
  const state = appState(app);
  if (!state.watching || !leaf) return false;
  const record = readRecord(app), kept = keptAfterActive(record, typeOfLeaf(leaf), inRight(app, leaf));
  if (kept.length === record.kept.length) return false;
  writeRecord(app, { ...record, kept });
  return true;
}

function noteLayout(app) {
  const state = appState(app);
  if (!state.watching) return false;
  const record = readRecord(app), kept = keptAfterLayout(record, rightLeaves(app).map(typeOfLeaf));
  if (kept.length === record.kept.length) return false;
  writeRecord(app, { ...record, kept });
  return true;
}

async function applyDefaults(app) {
  const record = writeRecord(app, emptyRecord());
  if (!record) return { closed: 0, added: 0 };
  const closed = closeReAdded(app);
  let added = 0;
  for (const type of DEFAULT_RIGHT_TABS) {
    if (!app?.viewRegistry?.getViewCreatorByType?.(type)) continue;
    if (await seedDefaultTab(app, type)) added += 1;
  }
  return { closed, added };
}

function useSidebarTabs(plugin, { defaultTab = "" } = {}) {
  const app = plugin?.app, ws = app?.workspace;
  if (!ws) return false;
  guardStartup(app);
  plugin.registerEvent?.(ws.on("active-leaf-change", leaf => noteActiveLeaf(app, leaf)));
  plugin.registerEvent?.(ws.on("layout-change", () => noteLayout(app)));
  plugin.register?.(() => { if (appState(app).guard) releaseGuard(app); });
  const ready = () => { settleStartup(app); if (defaultTab) void seedDefaultTab(app, defaultTab).catch(() => false); };
  const { startupScheduler } = require("./startup");
  void startupScheduler(app).when("layout").then(reached => { if (reached) ready(); });
  return true;
}

async function revealSideView(app, view) {
  const leaf = view?.leaf;
  if (!leaf) return null;
  await app.workspace.revealLeaf?.(leaf);
  app.workspace.setActiveLeaf?.(leaf, { focus: true });
  return view;
}

module.exports = {
  SIDEBAR_TABS_KEY, SIDEBAR_TABS_FORMAT, CLOSED_BY_DEFAULT, DEFAULT_RIGHT_TABS, DEVICE_TABS, STARTUP_GUARD_MS,
  readRecord, writeRecord, closedTypes, refusesSideLeaf, keptAfterActive, keptAfterLayout, seedDecision, withoutTabs, withDeviceTabs,
  guardStartup, releaseGuard, settleStartup, closeReAdded, seedDefaultTab, noteActiveLeaf, noteLayout, applyDefaults, useSidebarTabs, revealSideView,
};
