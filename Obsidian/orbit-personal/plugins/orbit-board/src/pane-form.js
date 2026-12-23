"use strict";

const { same, assertUnchanged } = require("./ui");

const pick = (values, keys) => Object.fromEntries(keys.map(key => [key, values[key]]));
const differing = (values, base) => Object.keys(values).filter(key => !same(values[key], base[key]));

class PaneForm {
  constructor({ shape, stored, read, fill, accept = () => {}, showLatest }) {
    Object.assign(this, { shape, base: stored, read, fill, accept, showLatest, sent: null });
  }
  unsaved(base = this.base) { const now = this.read(); return pick(now, differing(now, base)); }
  draft(accept = true) {
    if (accept) this.accept();
    const base = { ...this.base, ...this.sent }, values = this.unsaved(base), keys = Object.keys(values);
    return keys.length ? { values, base: pick(base, keys) } : null;
  }
  restore(draft) {
    this.base = { ...this.base, ...draft.base };
    this.fill({ ...this.read(), ...draft.values });
  }
  follow(stored) {
    const mine = this.unsaved(), kept = differing(mine, stored);
    this.base = { ...stored, ...pick(this.base, kept) };
    this.fill({ ...stored, ...mine });
  }
  changes(stored) {
    const mine = this.unsaved(), touched = differing(mine, stored), late = touched.filter(key => !same(this.base[key], stored[key]));
    try { assertUnchanged(this.base, stored, touched); }
    catch (error) {
      this.base = { ...this.base, ...pick(stored, late) };
      this.showLatest(late, stored);
      throw error;
    }
    return pick(mine, touched);
  }
  async save(write) {
    this.accept();
    const sent = this.sent = this.read();
    try {
      const stored = await write(sent);
      const later = pick(this.read(), differing(this.read(), sent));
      if (stored) { this.base = stored; this.fill({ ...stored, ...later }); }
      return later;
    } finally { this.sent = null; }
  }
}

module.exports = { PaneForm };
