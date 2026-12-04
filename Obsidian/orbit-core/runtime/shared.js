"use strict";

const ORBIT_SHARED_KEY = Symbol.for("orbit.shared.v1");
const RESERVED_SLOTS = new Set(["slots", "owners", "__proto__", "constructor", "prototype"]);

function createRegistry() {
  return {
    layout: null,
    accountStates: new Set(),
    router: null,
    sidebarGuards: null,
    flash: null,
    gitClients: new Map(),
    kitRuntime: Object.create(null),
    slots: new Map(),
    owners: new Map(),
  };
}

function getShared(app) {
  const host = app && typeof app === "object" ? app : globalThis;
  const existing = host[ORBIT_SHARED_KEY];
  if (existing && existing.slots instanceof Map) return existing;
  const registry = createRegistry();
  try {
    Object.defineProperty(host, ORBIT_SHARED_KEY, { value: registry, configurable: true, enumerable: false, writable: false });
  } catch {
    host[ORBIT_SHARED_KEY] = registry;
  }
  return registry;
}

function registerShared(app, slot, value, owner = null) {
  const shared = getShared(app);
  const token = owner || Symbol(String(slot));
  shared.slots.set(slot, { value, owner: token });
  if (!RESERVED_SLOTS.has(slot)) shared[slot] = value;
  if (!shared.owners.has(token)) shared.owners.set(token, new Set());
  shared.owners.get(token).add(slot);
  return () => {
    const entry = shared.slots.get(slot);
    if (entry && entry.owner === token) {
      shared.slots.delete(slot);
      if (!RESERVED_SLOTS.has(slot)) delete shared[slot];
    }
    const held = shared.owners.get(token);
    if (held) {
      held.delete(slot);
      if (!held.size) shared.owners.delete(token);
    }
  };
}

function releaseSharedOwner(app, owner) {
  if (!owner) return;
  const shared = getShared(app);
  const held = shared.owners.get(owner);
  if (held) {
    for (const slot of held) {
      const entry = shared.slots.get(slot);
      if (entry && entry.owner === owner) {
        shared.slots.delete(slot);
        if (!RESERVED_SLOTS.has(slot)) delete shared[slot];
      }
    }
    shared.owners.delete(owner);
  }
  shared.router?.releaseOwner?.(owner);
}

module.exports = { ORBIT_SHARED_KEY, getShared, registerShared, releaseSharedOwner };
