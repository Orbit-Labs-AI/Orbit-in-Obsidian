"use strict";
const { validLogin } = require("../../orbit-core/runtime/login");

const PROVIDER_ID = /^[a-z0-9][a-z0-9._:-]{0,63}$/, CATEGORY = /^[a-z][a-z0-9-]{0,63}$/;
const PROVIDED_KIND = "provided";
const clean = (v, max) => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f-\u009f]/g, " ").trim().slice(0, max) : "");

function providedItem(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || typeof raw.id !== "string" || !raw.id || raw.id.length > 256) return null;
  if ((raw.section !== "todo" && raw.section !== "activity") || typeof raw.category !== "string" || !CATEGORY.test(raw.category)) return null;
  const title = clean(raw.title, 300);
  if (!title) return null;
  return {
    key: raw.id, section: raw.section, category: raw.category, title, reason: clean(raw.reason, 200),
    sender: validLogin(raw.sender || "") ? raw.sender : "", at: Number.isSafeInteger(raw.at) && raw.at > 0 ? raw.at : 0,
    open: typeof raw.open === "function" ? raw.open : null,
  };
}

class ProvidedRows {
  constructor({ rowIdOf, onChange = () => {}, report = () => {} }) {
    Object.assign(this, { rowIdOf, onChange, report, providers: new Map(), opened: new Map() });
  }
  provide(id, provider) {
    if (typeof id !== "string" || !PROVIDER_ID.test(id)) throw new TypeError("A provider id is 1-64 lowercase letters, digits, dots, colons or dashes.");
    if (!provider || typeof provider.list !== "function") throw new TypeError("A provider needs a list() function.");
    this.drop(id);
    const entry = { provider, off: null };
    this.providers.set(id, entry);
    if (typeof provider.onChange === "function") {
      try {
        const off = provider.onChange(() => { if (this.providers.get(id) === entry) this.onChange(id); });
        entry.off = typeof off === "function" ? off : null;
      } catch (e) { this.report("subscribe", id, e); }
    }
    this.onChange(id);
    return () => { if (this.providers.get(id) === entry) this.withdraw(id); };
  }
  withdraw(id) { return this.drop(id) ? (this.onChange(id), true) : false; }
  drop(id) {
    const entry = this.providers.get(id);
    if (!entry) return false;
    this.providers.delete(id);
    try { entry.off?.(); } catch (e) { this.report("unsubscribe", id, e); }
    return true;
  }
  rows(actor) {
    const todo = [], activity = [], opened = new Map();
    if (!actor) return (this.opened = opened, { todo, activity });
    for (const [pid, { provider }] of this.providers) {
      let listed;
      try { listed = provider.list(); } catch (e) { this.report("list", pid, e); continue; }
      if (!Array.isArray(listed)) continue;
      const keys = new Set();
      for (const raw of listed.slice(0, 200)) {
        const item = providedItem(raw);
        if (!item || keys.has(item.key)) continue;
        keys.add(item.key);
        const id = this.rowIdOf(actor, pid, item.key);
        opened.set(id, item.open);
        (item.section === "todo" ? todo : activity).push({
          id, kind: PROVIDED_KIND, provider: pid, targetId: item.key, category: item.category,
          title: item.title, reason: item.reason || item.category, sourcePath: "", due: "",
          ...(item.sender ? { sender: item.sender } : {}), ...(item.at ? { at: item.at } : {}),
        });
      }
    }
    this.opened = opened;
    return { todo, activity };
  }
  async open(id, event = null) {
    const fn = this.opened.get(id);
    if (typeof fn !== "function") throw new Error("This item is no longer available.");
    return fn({ event });
  }
  dispose() { for (const id of [...this.providers.keys()]) this.drop(id); this.opened = new Map(); }
}

module.exports = { ProvidedRows, PROVIDED_KIND };
