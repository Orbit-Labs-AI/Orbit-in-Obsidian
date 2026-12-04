"use strict";

const { ReplicatedState, reloadLiveStates, DEVICE, LOGIN, FUTURE } = require("../orbit-core/storage/account-state");
const { newId } = require("../orbit-core/runtime/ids");
const { place } = require("./store-layout");

const generatedDeviceIds = new WeakMap();
let fallbackDeviceId = null;
const DAY = 864e5;
const accountFolder = login => `${place("accounts")}/${login}`;
const accountPath = (login, ns, device) => `${accountFolder(login)}/${ns}--${device}.json`;
const isObj = v => Boolean(v) && typeof v === "object" && !Array.isArray(v);

class AccountState extends ReplicatedState {
  constructor(app, options = {}) {
    const login = String(options?.login || "").trim();
    if (!LOGIN.test(login)) throw new Error("Account state needs a valid login.");
    super(app, { ...options, login, folderOf: accountFolder, statePathOf: accountPath });
    this.isAccountState = true;
  }
  entries(prefix = "") {
    this.trimMerged();
    const time = this.clock(), out = new Map();
    for (const [k, e] of this.merged) if ((!prefix || k.startsWith(prefix)) && this.keepEntry(k, e, time) && e.value !== null) out.set(k, e);
    return out;
  }
  set(key, value, at) { return this.setMany({ [key]: value }, at); }
  delete(key, at) { return this.setMany({ [key]: null }, at); }
  touch(key) { const v = this.get(key); return v === undefined ? false : this.setMany({ [key]: v }); }
  setMany(values, at) {
    if (this.disposed || !isObj(values)) return false;
    const explicit = at !== undefined && at !== null, nowMs = this.clock(), updates = [];
    for (const [k, v] of Object.entries(values)) {
      const cur = this.merged.get(k), ownAt = this.own.get(k)?.at || 0;
      const stamp = explicit && Number.isFinite(Number(at)) ? Math.floor(Number(at)) : nowMs;
      const targetAt = explicit ? Math.min(Math.max(stamp, ownAt + 1), nowMs + FUTURE) : Math.min(Math.max(nowMs, ownAt + 1, (cur?.at || 0) + 1), nowMs + FUTURE);
      if (explicit && cur && cur.at > targetAt) continue;
      if (cur && JSON.stringify(cur.value) === JSON.stringify(v) && targetAt - cur.at < DAY) continue;
      updates.push([k, v, targetAt]);
    }
    if (!updates.length) return false;
    const before = new Map(updates.map(([k]) => [k, this.own.get(k)])), byTime = new Map();
    for (const [k, v, t] of updates) { const g = byTime.get(t); if (g) g.push([k, v]); else byTime.set(t, [[k, v]]); }
    for (const [t, g] of byTime) super.setMany(g, t);
    return [...before].some(([k, prev]) => this.own.get(k) !== prev);
  }
}

function deviceIdOf(app) {
  try { const id = app?.plugins?.plugins?.["orbit-identity"]?.api?.deviceId?.(); if (DEVICE.test(id || "")) return id; } catch {}
  try { const s = app?.loadLocalStorage?.("orbit-identity-device"); if (DEVICE.test(s || "")) return s; } catch {}
  const cached = app && typeof app === "object" ? generatedDeviceIds.get(app) : fallbackDeviceId;
  if (DEVICE.test(cached || "")) return cached;
  const gen = String(newId()).toLowerCase();
  try { app?.saveLocalStorage?.("orbit-identity-device", gen); } catch {}
  if (app && typeof app === "object") generatedDeviceIds.set(app, gen); else fallbackDeviceId = gen;
  return gen;
}

const reloadAccountStates = () => reloadLiveStates(s => s?.isAccountState === true || s instanceof AccountState);

module.exports = { AccountState, reloadAccountStates, accountPath, deviceIdOf };
