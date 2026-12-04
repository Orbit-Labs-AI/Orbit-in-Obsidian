"use strict";

const SIDEBAR_TABS_KEY = "orbit-sidebar-tabs";
const SIDEBAR_TABS_FORMAT = 1;
const CLOSED_BY_DEFAULT = Object.freeze(["backlink", "outgoing-link", "outline", "footnotes", "tag"]);
const DEFAULT_RIGHT_TABS = Object.freeze(["orbit-notify-inbox", "orbit-comments-sidebar"]);
const DEVICE_TABS = Object.freeze([...CLOSED_BY_DEFAULT, ...DEFAULT_RIGHT_TABS]);
const REGISTRY_KEY = Symbol.for("orbit.sidebarTabs.v1");
const SETTLE_STEP_MS = 50;
const SETTLE_LIMIT_MS = 1000;

const isObj = v => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const names = v => (Array.isArray(v) ? [...new Set(v.filter(x => typeof x === "string" && x))] : []);
const emptyRecord = () => ({ v: SIDEBAR_TABS_FORMAT, seeded: [], kept: [] });

function readRecord(app) {
  let value = null;
  try { value = app?.loadLocalStorage?.(SIDEBAR_TABS_KEY) ?? null; } catch { value = null; }
  if (typeof value === "string") { try { value = JSON.parse(value); } catch { value = null; } }
  return isObj(value) && value.v === SIDEBAR_TABS_FORMAT
    ? { v: SIDEBAR_TABS_FORMAT, seeded: names(value.seeded), kept: names(value.kept) }
    : emptyRecord();
}

function writeRecord(app, record) {
  const next = { v: SIDEBAR_TABS_FORMAT, seeded: names(record?.seeded), kept: names(record?.kept) };
  try { app?.saveLocalStorage?.(SIDEBAR_TABS_KEY, next); } catch { return null; }
  return next;
}

function closedTypes(record, closed = CLOSED_BY_DEFAULT) {
  const kept = new Set(names(record?.kept));
  return closed.filter(type => !kept.has(type));
}

function refusesSideLeaf(type, side, options, record, closed = CLOSED_BY_DEFAULT) {
  if (side !== "right" || !closedTypes(record, closed).includes(type)) return false;
  const { active = false, reveal = true, state } = isObj(options) ? options : {};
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
  return names(record?.seeded).includes(type) ? "done" : presentTypes.includes(type) ? "mark" : "add";
}

function defaultTabPlan(type, record, rightTypes, otherTypes = []) {
  const found = rightTypes.flatMap((item, index) => (item === type ? [index] : []));
  return { close: found.slice(1), seed: seedDecision(type, record, [...rightTypes, ...otherTypes]) };
}

const leafType = node => (isObj(node) && node.type === "leaf" && isObj(node.state) && typeof node.state.type === "string" ? node.state.type : null);

function withoutTabs(node, types) {
  if (!isObj(node)) return node;
  const drop = new Set(types);
  const walk = item => {
    if (!isObj(item)) return item;
    if (!Array.isArray(item.children)) return { ...item };
    const children = item.children.filter(child => !drop.has(leafType(child))).map(walk);
    const out = { ...item, children };
    if (typeof out.currentTab === "number" && out.currentTab >= children.length) out.currentTab = Math.max(0, children.length - 1);
    return out;
  };
  return walk(node);
}

function withDeviceTabs(teamSide, ownSide, types = DEVICE_TABS) {
  if (!isObj(teamSide)) return teamSide;
  const next = withoutTabs(teamSide, types);
  const wanted = new Set(types), own = [];
  const collect = item => {
    if (!isObj(item)) return;
    if (wanted.has(leafType(item))) own.push(item);
    for (const child of Array.isArray(item.children) ? item.children : []) collect(child);
  };
  collect(ownSide);
  if (!own.length) return next;
  const findTabs = item => (!isObj(item) ? null : item.type === "tabs" ? item : (Array.isArray(item.children) ? item.children.reduce((acc, c) => acc || findTabs(c), null) : null));
  const group = findTabs(next);
  if (group) group.children = [...group.children, ...own.map(leaf => JSON.parse(JSON.stringify(leaf)))];
  return next;
}

function appState(app) {
  const reg = globalThis[REGISTRY_KEY]?.apps instanceof WeakMap ? globalThis[REGISTRY_KEY] : (globalThis[REGISTRY_KEY] = { apps: new WeakMap() });
  if (!reg.apps.has(app)) reg.apps.set(app, { guard: null, guardOwners: new Set(), settled: false, watching: false });
  const state = reg.apps.get(app);
  if (!state.guardOwners) state.guardOwners = new Set();
  return state;
}

function rightLeaves(app) {
  const leaves = [];
  const walk = item => {
    if (!item) return;
    if (typeof item.getViewState === "function" && !Array.isArray(item.children)) { leaves.push(item); return; }
    for (const child of Array.isArray(item.children) ? item.children : []) walk(child);
  };
  walk(app?.workspace?.rightSplit);
  return leaves;
}

const typeOfLeaf = leaf => { try { return leaf?.getViewState?.()?.type || leaf?.view?.getViewType?.() || ""; } catch { return ""; } };
const inRight = (app, leaf) => rightLeaves(app).includes(leaf);

function releaseGuard(app, owner = null) {
  const state = appState(app);
  if (owner) {
    state.guardOwners.delete(owner);
    if (state.guardOwners.size > 0) return;
  } else {
    state.guardOwners.clear();
  }
  const entry = state.guard;
  state.guard = null;
  if (!entry || entry.ws.ensureSideLeaf !== entry.wrapper) return;
  if (entry.own) entry.ws.ensureSideLeaf = entry.original;
  else delete entry.ws.ensureSideLeaf;
}

function guardStartup(app, owner = null) {
  const ws = app?.workspace, state = appState(app);
  if (!ws || ws.layoutReady || typeof ws.ensureSideLeaf !== "function") return false;
  if (owner) state.guardOwners.add(owner);
  if (state.guard) return false;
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
    try { leaf.detach(); count += 1; } catch {}
  }
  return count;
}

function settleStartup(app) {
  const state = appState(app);
  if (state.settled) return false;
  state.settled = true;
  closeReAdded(app);
  state.watching = true;
  return true;
}

function pauseFor(timing, ms, signal) {
  return new Promise(resolve => {
    if (signal?.aborted) { resolve(false); return; }
    const stop = () => { cancel(); resolve(false); };
    const cancel = timing.later(() => { signal?.removeEventListener?.("abort", stop); resolve(true); }, ms);
    signal?.addEventListener?.("abort", stop, { once: true });
  });
}

async function viewsRestored(app, { signal = null, limitMs = SETTLE_LIMIT_MS } = {}) {
  const timing = require("./frame").windowTiming(null);
  const pending = rightLeaves(app).filter(leaf => typeOfLeaf(leaf) === "empty");
  if (!(await pauseFor(timing, 0, signal))) return false;
  for (let waited = 0; waited < limitMs && pending.some(leaf => typeOfLeaf(leaf) === "empty" && inRight(app, leaf)); waited += SETTLE_STEP_MS) {
    if (!(await pauseFor(timing, SETTLE_STEP_MS, signal))) return false;
  }
  return true;
}

async function seedDefaultTab(app, type) {
  const ws = app?.workspace;
  if (!ws || !type) return false;
  const leaves = rightLeaves(app);
  const plan = defaultTabPlan(type, readRecord(app), leaves.map(typeOfLeaf), (ws.getLeavesOfType?.(type) || []).map(() => type));
  for (const index of plan.close) { try { leaves[index].detach(); } catch {} }
  if (plan.seed === "done") return false;
  if (plan.seed === "add") {
    if (typeof ws.ensureSideLeaf === "function") await ws.ensureSideLeaf(type, "right", { reveal: false, active: false });
    else await ws.getRightLeaf?.(false)?.setViewState?.({ type, active: false });
  }
  const latest = readRecord(app);
  writeRecord(app, { ...latest, seeded: [...latest.seeded, type] });
  return plan.seed === "add";
}

function updateKept(app, compute) {
  const state = appState(app);
  if (!state.watching) return false;
  const record = readRecord(app), kept = compute(record);
  if (kept.length === record.kept.length) return false;
  writeRecord(app, { ...record, kept });
  return true;
}

const noteActiveLeaf = (app, leaf) => (leaf ? updateKept(app, rec => keptAfterActive(rec, typeOfLeaf(leaf), inRight(app, leaf))) : false);
const noteLayout = app => updateKept(app, rec => keptAfterLayout(rec, rightLeaves(app).map(typeOfLeaf)));

async function applyDefaults(app) {
  if (!writeRecord(app, emptyRecord())) return { closed: 0, added: 0 };
  const closed = closeReAdded(app);
  let added = 0;
  for (const type of DEFAULT_RIGHT_TABS) {
    if (app?.viewRegistry?.getViewCreatorByType?.(type) && await seedDefaultTab(app, type)) added += 1;
  }
  return { closed, added };
}

function useSidebarTabs(plugin, { defaultTab = "" } = {}) {
  const app = plugin?.app, ws = app?.workspace;
  if (!ws) return false;
  const guardToken = Symbol("sidebar-guard");
  guardStartup(app, guardToken);
  if (typeof ws.on === "function") {
    plugin.registerEvent?.(ws.on("active-leaf-change", leaf => noteActiveLeaf(app, leaf)));
    plugin.registerEvent?.(ws.on("layout-change", () => noteLayout(app)));
  }
  const lifetime = new AbortController();
  plugin.register?.(() => { lifetime.abort(); releaseGuard(app, guardToken); });
  const ready = async () => {
    settleStartup(app);
    if (defaultTab && await viewsRestored(app, { signal: lifetime.signal })) await seedDefaultTab(app, defaultTab);
  };
  void require("./startup").startupScheduler(app).when("layout", { signal: lifetime.signal })
    .then(reached => (reached && !lifetime.signal.aborted ? ready() : false)).catch(() => false);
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
  SIDEBAR_TABS_KEY, SIDEBAR_TABS_FORMAT, CLOSED_BY_DEFAULT, DEFAULT_RIGHT_TABS, DEVICE_TABS,
  readRecord, writeRecord, closedTypes, refusesSideLeaf, keptAfterActive, keptAfterLayout, seedDecision, defaultTabPlan, withoutTabs, withDeviceTabs,
  guardStartup, releaseGuard, settleStartup, closeReAdded, viewsRestored, seedDefaultTab, noteActiveLeaf, noteLayout, applyDefaults, useSidebarTabs, revealSideView,
};
