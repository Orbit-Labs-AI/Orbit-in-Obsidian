"use strict";

const KEY = "orbit-kept-settings", SCHEMA = 1;
const nfc = path => path.normalize("NFC");
const isList = docs => Array.isArray(docs) && docs.every(doc => typeof doc === "string" && doc);

class KeptSettings {
  constructor(app) {
    let stored = null;
    try { stored = app.loadLocalStorage?.(KEY); } catch {}
    this.app = app;
    this.pages = new Map(Object.entries((stored?.schema === SCHEMA && stored.pages) || {}).filter(([, docs]) => isList(docs)));
  }
  put(path, doc) { this.save(path, [...new Set([...(this.pages.get(nfc(path)) || []), doc])]); }
  take(path) {
    const docs = (path && this.pages.get(nfc(path))) || [];
    if (docs.length) this.save(path, []);
    return docs;
  }
  save(path, docs) {
    if (docs.length) this.pages.set(nfc(path), docs); else this.pages.delete(nfc(path));
    try { this.app.saveLocalStorage?.(KEY, this.pages.size ? { schema: SCHEMA, pages: Object.fromEntries(this.pages) } : null); } catch {}
  }
}

module.exports = { KeptSettings };
