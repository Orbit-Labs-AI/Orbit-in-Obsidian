"use strict";
const { validLogin } = require("../../orbit-core/runtime/login");

const PROVIDER_ID = /^[a-z0-9][a-z0-9._:-]{0,63}$/;
const PROVIDED_CATEGORY = /^[a-z][a-z0-9-]{0,63}$/;
const PROVIDED_SECTIONS = Object.freeze(["todo", "activity"]);
const PROVIDED_ROWS_MAX = 200;
const PROVIDED_KEY_MAX = 256;
const PROVIDED_TITLE_MAX = 300;
const PROVIDED_REASON_MAX = 200;
const PROVIDED_KIND = "provided";

const isObject = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const cleanText = (value, max) => (typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f-\u009f]/g, " ").trim().slice(0, max) : "");

function providedItem(item) {
  if (!isObject(item) || typeof item.id !== "string" || !item.id || item.id.length > PROVIDED_KEY_MAX) return null;
  if (!PROVIDED_SECTIONS.includes(item.section) || typeof item.category !== "string" || !PROVIDED_CATEGORY.test(item.category)) return null;
  const title = cleanText(item.title, PROVIDED_TITLE_MAX);
  if (!title) return null;
  return {
    key: item.id,
    section: item.section,
    category: item.category,
    title,
    reason: cleanText(item.reason, PROVIDED_REASON_MAX),
    sender: validLogin(item.sender || "") ? item.sender : "",
    at: Number.isSafeInteger(item.at) && item.at > 0 ? item.at : 0,
    open: typeof item.open === "function" ? item.open : null,
  };
}

class ProvidedRows {
  constructor({ rowIdOf, onChange = () => {}, report = () => {} }) {
    Object.assign(this, { rowIdOf, onChange, report });
    this.providers = new Map();
    this.opened = new Map();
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
      } catch (error) { this.report("subscribe", id, error); }
    }
    this.onChange(id);
    return () => { if (this.providers.get(id) === entry) this.withdraw(id); };
  }

  withdraw(id) {
    if (!this.drop(id)) return false;
    this.onChange(id);
    return true;
  }

  drop(id) {
    const entry = this.providers.get(id);
    if (!entry) return false;
    this.providers.delete(id);
    try { entry.off?.(); } catch (error) { this.report("unsubscribe", id, error); }
    return true;
  }

  rows(actor) {
    const todo = [], activity = [], opened = new Map();
    if (!actor) { this.opened = opened; return { todo, activity }; }
    for (const [providerId, { provider }] of this.providers) {
      let listed;
      try { listed = provider.list(); } catch (error) { this.report("list", providerId, error); continue; }
      if (!Array.isArray(listed)) continue;
      const keys = new Set();
      for (const raw of listed.slice(0, PROVIDED_ROWS_MAX)) {
        const item = providedItem(raw);
        if (!item || keys.has(item.key)) continue;
        keys.add(item.key);
        const id = this.rowIdOf(actor, providerId, item.key);
        const row = { id, kind: PROVIDED_KIND, provider: providerId, targetId: item.key, category: item.category, title: item.title, reason: item.reason || item.category, sourcePath: "", due: "",
          ...(item.sender ? { sender: item.sender } : {}), ...(item.at ? { at: item.at } : {}) };
        opened.set(id, item.open);
        (item.section === "todo" ? todo : activity).push(row);
      }
    }
    this.opened = opened;
    return { todo, activity };
  }

  async open(id, event = null) {
    const open = this.opened.get(id);
    if (typeof open !== "function") throw new Error("This item is no longer available.");
    return open({ event });
  }

  dispose() {
    for (const id of [...this.providers.keys()]) this.drop(id);
    this.opened = new Map();
  }
}

module.exports = {
  ProvidedRows,
  providedItem,
  PROVIDER_ID,
  PROVIDED_KIND,
  PROVIDED_SECTIONS,
  PROVIDED_ROWS_MAX,
  PROVIDED_KEY_MAX,
  PROVIDED_TITLE_MAX,
  PROVIDED_REASON_MAX,
};
