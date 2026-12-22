"use strict";

const { same } = require("./config-policy");
const { isObj } = require("./git");

const WINDOW_MS = 3600000;
const equal = (a, b) => a === b || (a !== undefined && b !== undefined && same(a, b));

function changes(before, next, visit, path = []) {
  if (!isObj(next)) return;
  for (const k of new Set([...Object.keys(before || {}), ...Object.keys(next)])) {
    const old = before && Object.hasOwn(before, k) ? before[k] : undefined, value = Object.hasOwn(next, k) ? next[k] : undefined;
    const parts = [...path, k];
    if (isObj(old) && isObj(value)) { changes(old, value, visit, parts); continue; }
    if (equal(old, value)) continue;
    if (!visit(JSON.stringify(parts), parts.join("."), old, value)) {
      if (old === undefined) delete next[k]; else next[k] = old;
    }
  }
}

class SettingAttempts {
  constructor(limit) { this.limit = limit; this.plugins = new Map(); }
  clear() { this.plugins.clear(); }
  plan(id, { local, merged, remote, agreed }, now = Date.now()) {
    const records = this.plugins.get(id) || new Map(), writes = [], replies = [], held = [];
    for (const [key, record] of records) if (now - record.since >= WINDOW_MS) records.delete(key);
    changes(local, merged, (key, name, old, value) => {
      const last = records.get(key), tries = last && equal(last.value, value) ? last.tries : 0;
      if (tries >= this.limit) { held.push(name); return false; }
      writes.push([key, { value, tries: tries + 1, since: last?.since ?? now, replies: last?.replies || 0, pending: true }]);
      return true;
    });
    if (remote) changes(remote, agreed, (key, name, old) => {
      const last = records.get(key);
      if (!last?.pending || !equal(last.value, old)) return true;
      if (last.replies + 1 >= this.limit) { held.push(name); return false; }
      replies.push(last);
      return true;
    });
    return {
      held,
      applied: () => { for (const [key, record] of writes) records.set(key, record); this.plugins.set(id, records); },
      published: () => { for (const record of replies) { record.pending = false; record.replies++; } },
    };
  }
}

module.exports = { SettingAttempts };
