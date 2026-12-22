"use strict";

const { ReplicatedState, reloadLiveStates, DEVICE, LOGIN } = require("../orbit-core/storage/account-state");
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
    this.refreshAfter = DAY;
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
    const before = new Map(Object.keys(values).map(k => [k, this.own.get(k)]));
    super.setMany(values, at == null ? undefined : Number(at));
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
