"use strict";

const MODES = Object.freeze(["collab", "standalone", "personal"]);
const REGISTRY_KEY = Symbol.for("orbit.capabilities.registry");
const REGISTRY = (globalThis[REGISTRY_KEY] ||= new WeakMap());

function freezeCapabilityMap(entries) {
  const view = {};
  for (const [name, entry] of entries) {
    Object.defineProperty(view, name, { enumerable: true, configurable: false, value: entry.value });
  }
  return Object.freeze(view);
}

function makeOrbitHandle(state) {
  return Object.freeze({
    get mode() { return state.mode; },
    get modes() { return MODES; },
    get capabilities() {
      if (!state.cachedMap) state.cachedMap = freezeCapabilityMap(state.entries);
      return state.cachedMap;
    },
    has(name) { return state.entries.has(String(name || "")); },
    capability(name) { return state.entries.get(String(name || ""))?.value ?? null; },
    ownerOf(name) { return state.entries.get(String(name || ""))?.providerId ?? ""; },
    list() {
      if (!state.cachedKeys) state.cachedKeys = Object.freeze([...state.entries.keys()]);
      return state.cachedKeys;
    },
    isCollab() { return state.mode === "collab"; },
    isStandalone() { return state.mode === "standalone"; },
    isPersonal() { return state.mode === "personal"; },
  });
}

function stateFor(holder) {
  let state = REGISTRY.get(holder);
  if (!state) {
    state = { mode: "standalone", modeOwner: null, modeProvider: null, entries: new Map(), cachedMap: null, cachedKeys: null, handle: null };
    state.handle = makeOrbitHandle(state);
    REGISTRY.set(holder, state);
    try { Object.defineProperty(holder, "orbit", { enumerable: true, configurable: false, get() { return state.handle; } }); }
    catch { if (!holder.orbit) holder.orbit = state.handle; }
  }
  return state;
}

function orbitOf(app) {
  if (!app || typeof app !== "object") {
    return makeOrbitHandle({ mode: "standalone", modeOwner: null, entries: new Map(), cachedMap: null, cachedKeys: null });
  }
  return stateFor(app).handle;
}

function capabilityValue(rawValue) {
  if (typeof rawValue !== "object" || Object.isFrozen(rawValue)) return rawValue;
  const proto = Object.getPrototypeOf(rawValue);
  if (proto !== Object.prototype && proto !== null) return rawValue;
  return Object.freeze(Object.create(proto, Object.getOwnPropertyDescriptors(rawValue)));
}

function registerCapabilities(app, { mode = "", providerId = "", capabilities = {}, ownerToken = null } = {}) {
  if (!app || typeof app !== "object") throw new TypeError("registerCapabilities needs the Obsidian app.");
  const state = stateFor(app);
  const pid = String(providerId || "").trim();
  if (!pid) throw new Error("registerCapabilities requires a non-empty providerId.");
  const token = ownerToken || Symbol(pid);
  if (mode) {
    if (!MODES.includes(mode)) throw new Error(`Invalid Orbit mode: ${String(mode)}`);
    const sameProvider = state.modeProvider?.token === state.modeOwner && state.modeProvider?.providerId === pid;
    if (state.modeOwner && state.modeOwner !== token && !sameProvider && state.mode !== mode) {
      throw new Error(`Orbit mode is already owned (${state.mode}); cannot switch to ${mode} from ${pid}.`);
    }
  }
  const additions = [];
  for (const [rawKey, rawValue] of Object.entries(capabilities || {})) {
    const key = String(rawKey || "").trim();
    if (!key) throw new Error("Capability name must not be empty.");
    if (rawValue === undefined || rawValue === null) continue;
    const existing = state.entries.get(key);
    if (existing && existing.token !== token && existing.providerId !== pid) {
      throw new Error(`Capability "${key}" is already registered by ${existing.providerId}.`);
    }
    additions.push([key, capabilityValue(rawValue)]);
  }
  if (mode) { state.mode = mode; state.modeOwner = token; state.modeProvider = { token, providerId: pid }; }
  const ownedKeys = [];
  for (const [key, value] of additions) {
    state.entries.set(key, { providerId: pid, token, value });
    ownedKeys.push(key);
  }
  state.cachedMap = null;
  state.cachedKeys = null;
  return function unregister() {
    for (const key of ownedKeys) {
      if (state.entries.get(key)?.token === token) state.entries.delete(key);
    }
    if (state.modeOwner === token) { state.modeOwner = null; state.modeProvider = null; state.mode = "standalone"; }
    state.cachedMap = null;
    state.cachedKeys = null;
  };
}

const getCapability = (app, name) => orbitOf(app).capability(name);

module.exports = { MODES, orbitOf, getCapability, registerCapabilities };
