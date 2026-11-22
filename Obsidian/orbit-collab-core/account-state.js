"use strict";

const {
  ReplicatedState,
  reloadLiveStates,
  DEVICE,
  LOGIN,
  FUTURE,
} = require("../orbit-core/storage/account-state");
const { newId } = require("../orbit-core/runtime/ids");
const { place } = require("./store-layout");

const generatedDeviceIds = new WeakMap();
let fallbackDeviceId = null;

const DAY = 864e5;
const ACCOUNTS_ROOT_OF = () => place("accounts");
const accountFolder = login => `${ACCOUNTS_ROOT_OF()}/${login}`;
const accountPath = (login, namespace, device) => `${accountFolder(login)}/${namespace}--${device}.json`;
const isObject = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);

class AccountState extends ReplicatedState {
  constructor(app, options = {}) {
    const login = String(options?.login || "").trim();
    if (!LOGIN.test(login)) throw new Error("Account state needs a valid login.");
    super(app, {
      ...options,
      login,
      folderOf: actor => accountFolder(actor),
      statePathOf: (actor, namespace, device) => accountPath(actor, namespace, device),
    });
  }

  entries(prefix = "") {
    this.trimMerged();
    const time = this.clock();
    const out = new Map();
    for (const [key, entry] of this.merged) {
      if ((!prefix || key.startsWith(prefix)) && this.keepEntry(key, entry, time) && entry.value !== null) {
        out.set(key, entry);
      }
    }
    return out;
  }

  set(key, value, at) {
    return this.setMany({ [key]: value }, at);
  }

  delete(key, at) {
    return this.setMany({ [key]: null }, at);
  }

  touch(key) {
    const value = this.get(key);
    return value === undefined ? false : this.setMany({ [key]: value });
  }

  setMany(values, at) {
    if (this.disposed || !isObject(values)) return false;
    const explicit = at !== undefined && at !== null;
    const nowMs = this.clock();
    const updates = [];
    for (const [key, value] of Object.entries(values)) {
      const currentMerged = this.merged.get(key);
      const ownStamp = this.own.get(key)?.at || 0;
      const stampNum = explicit && Number.isFinite(Number(at)) ? Math.floor(Number(at)) : nowMs;
      const targetAt = explicit
        ? Math.min(Math.max(stampNum, ownStamp + 1), nowMs + FUTURE)
        : Math.min(Math.max(nowMs, ownStamp + 1, (currentMerged?.at || 0) + 1), nowMs + FUTURE);
      if (explicit && currentMerged && currentMerged.at > targetAt) continue;
      if (currentMerged && JSON.stringify(currentMerged.value) === JSON.stringify(value) && targetAt - currentMerged.at < DAY) {
        continue;
      }
      updates.push([key, value, targetAt]);
    }
    if (!updates.length) return false;
    const before = new Map(updates.map(([key]) => [key, this.own.get(key)]));
    const byTime = new Map();
    for (const [key, value, targetAt] of updates) {
      const group = byTime.get(targetAt);
      if (group) group.push([key, value]); else byTime.set(targetAt, [[key, value]]);
    }
    for (const [targetAt, group] of byTime) super.setMany(group, targetAt);
    return [...before].some(([key, previous]) => this.own.get(key) !== previous);
  }
}

function deviceIdOf(app) {
  try {
    const id = app?.plugins?.plugins?.["orbit-identity"]?.api?.deviceId?.();
    if (DEVICE.test(id || "")) return id;
  } catch {}
  try {
    const stored = typeof app?.loadLocalStorage === "function" ? app.loadLocalStorage("orbit-identity-device") : null;
    if (DEVICE.test(stored || "")) return stored;
  } catch {}
  const cached = app && typeof app === "object" ? generatedDeviceIds.get(app) : fallbackDeviceId;
  if (DEVICE.test(cached || "")) return cached;
  const generated = String(newId()).toLowerCase();
  try {
    if (typeof app?.saveLocalStorage === "function") app.saveLocalStorage("orbit-identity-device", generated);
  } catch {}
  if (app && typeof app === "object") generatedDeviceIds.set(app, generated);
  else fallbackDeviceId = generated;
  return generated;
}

function reloadAccountStates() {
  return reloadLiveStates(state => state instanceof AccountState);
}

module.exports = {
  AccountState,
  reloadAccountStates,
  accountPath,
  deviceIdOf,
};
