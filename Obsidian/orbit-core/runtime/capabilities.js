"use strict";

const MODES = Object.freeze(["collab", "standalone", "personal"]);
const REGISTRY_KEY = Symbol.for("orbit.capabilities.registry");
const REGISTRY = (globalThis[REGISTRY_KEY] ||= new WeakMap());

function validMode(mode) {
  return MODES.includes(mode);
}

function freezeCapabilityMap(entries) {
  const view = {};
  for (const [name, entry] of entries) {
    Object.defineProperty(view, name, {
      enumerable: true,
      configurable: false,
      value: entry.value,
    });
  }
  return Object.freeze(view);
}

function makeOrbitHandle(state) {
  const handle = {
    get mode() { return state.mode; },
    get modes() { return MODES; },
    get capabilities() { return freezeCapabilityMap(state.entries); },
    has(name) { return state.entries.has(String(name || "")); },
    capability(name) { return state.entries.get(String(name || ""))?.value ?? null; },
    ownerOf(name) { return state.entries.get(String(name || ""))?.providerId ?? ""; },
    list() { return Object.freeze([...state.entries.keys()]); },
    isCollab() { return state.mode === "collab"; },
    isStandalone() { return state.mode === "standalone"; },
    isPersonal() { return state.mode === "personal"; },
  };
  return Object.freeze(handle);
}

function stateFor(holder) {
  let state = REGISTRY.get(holder);
  if (!state) {
    state = {
      mode: "standalone",
      modeOwner: null,
      entries: new Map(),
      handle: null,
    };
    state.handle = makeOrbitHandle(state);
    REGISTRY.set(holder, state);
    try {
      Object.defineProperty(holder, "orbit", {
        enumerable: true,
        configurable: false,
        get() { return state.handle; },
      });
    } catch {
      if (!holder.orbit) holder.orbit = state.handle;
    }
  }
  return state;
}

function orbitOf(app) {
  if (!app || typeof app !== "object") {
    const empty = { mode: "standalone", modeOwner: null, entries: new Map(), handle: null };
    return makeOrbitHandle(empty);
  }
  return stateFor(app).handle;
}

function capabilityValue(rawValue) {
  if (typeof rawValue !== "object" || Object.isFrozen(rawValue)) return rawValue;
  const prototype = Object.getPrototypeOf(rawValue);
  if (prototype !== Object.prototype && prototype !== null) return rawValue;
  return Object.freeze(Object.create(prototype, Object.getOwnPropertyDescriptors(rawValue)));
}

function registerCapabilities(app, { mode = "", providerId = "", capabilities = {}, ownerToken = null } = {}) {
  if (!app || typeof app !== "object") throw new TypeError("registerCapabilities needs the Obsidian app.");
  const state = stateFor(app);
  const pid = String(providerId || "").trim();
  if (!pid) throw new Error("registerCapabilities requires a non-empty providerId.");
  const token = ownerToken || Symbol(pid);

  if (mode) {
    if (!validMode(mode)) throw new Error(`Invalid Orbit mode: ${String(mode)}`);
    const ownedBySameProvider = state.modeProvider?.token === state.modeOwner && state.modeProvider?.providerId === pid;
    const heldByOther = state.modeOwner && state.modeOwner !== token && !ownedBySameProvider;
    if (heldByOther && state.mode !== mode) {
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

  if (mode) {
    state.mode = mode;
    state.modeOwner = token;
    state.modeProvider = { token, providerId: pid };
  }
  const ownedKeys = [];
  for (const [key, value] of additions) {
    state.entries.set(key, { providerId: pid, token, value });
    ownedKeys.push(key);
  }

  return function unregister() {
    for (const key of ownedKeys) {
      const current = state.entries.get(key);
      if (current && current.token === token) state.entries.delete(key);
    }
    if (state.modeOwner === token) {
      state.modeOwner = null;
      state.modeProvider = null;
      state.mode = "standalone";
    }
  };
}

function getCapability(app, name) {
  return orbitOf(app).capability(name);
}

module.exports = {
  MODES,
  orbitOf,
  getCapability,
  registerCapabilities,
};
