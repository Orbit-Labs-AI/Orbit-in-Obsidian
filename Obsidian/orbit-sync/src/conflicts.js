"use strict";

const { Modal } = require("obsidian");
const { t } = require("../../orbit-core/runtime/i18n");
const { resolveAnchor, normalized } = require("../../orbit-collab-core/comment-anchor");
const { formatJson } = require("./merge");

const KINDS = new Set(["text", "frontmatter", "json", "binary", "deleted", "moved", "special"]);
const UNSAFE = new Set(["__proto__", "constructor", "prototype"]), ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const leadBom = s => (s.charCodeAt(0) === 0xfeff ? 1 : 0), str = v => (typeof v === "string" ? v : "");

function validRecord(v) {
  if (!v || typeof v !== "object" || v.schema !== 1 || !ID.test(v.id) || typeof v.path !== "string" || !v.path || !KINDS.has(v.kind)) return null;
  const num = k => (Number.isInteger(v[k]) && v[k] >= 0 ? v[k] : 0);
  return {
    schema: 1, id: v.id, path: v.path, kind: v.kind, at: Number(v.at) || 0, line: num("line"), from: num("from"), to: Math.max(num("from"), num("to")),
    quote: str(v.quote), prefix: str(v.prefix), suffix: str(v.suffix), base: str(v.base), ours: str(v.ours), theirs: str(v.theirs),
    oursLogin: str(v.oursLogin), theirsLogin: str(v.theirsLogin), copyPath: str(v.copyPath), pointer: Array.isArray(v.pointer) ? v.pointer : null,
    deletedBy: v.deletedBy === "ours" ? "ours" : "theirs",
  };
}

function locatePassage(raw, rec) {
  const text = normalized(raw);
  if (rec.quote.trim() && rec.quote.length <= 4000) {
    try {
      const found = resolveAnchor({ kind: "range", path: rec.path, documentKey: "", documentHash: "0".repeat(64), textHash: "0".repeat(64),
        from: rec.from, to: rec.to, quote: rec.quote, prefix: rec.prefix.slice(-64), suffix: rec.suffix.slice(0, 64) }, raw, [], { strict: true });
      if (found.status === "attached") return { from: found.from, to: found.to };
    } catch {}
  }
  const unique = n => { const at = text.indexOf(n); return at >= 0 && text.indexOf(n, at + 1) < 0 ? at : -1; };
  if (rec.quote) { const at = unique(rec.quote); return at >= 0 ? { from: at, to: at + rec.quote.length } : null; }
  if (rec.prefix || rec.suffix) { const at = unique(rec.prefix + rec.suffix); return at >= 0 ? { from: at + rec.prefix.length, to: at + rec.prefix.length } : null; }
  return null;
}

function keyAt(parent, step, requireOwn = true) {
  const k = step && typeof step === "object" ? (Array.isArray(parent) ? parent.findIndex(x => String(x?.id) === String(step.id)) : -1) : step;
  if (k === -1 || parent === null || typeof parent !== "object" || UNSAFE.has(k) || (requireOwn && !Object.hasOwn(parent, k))) {
    throw new Error(t("The changed value is no longer in the file. Open it and edit it by hand."));
  }
  return k;
}

function getAt(root, ptr) {
  let node = root;
  for (const step of ptr) {
    const k = step && typeof step === "object" ? (Array.isArray(node) ? node.findIndex(x => String(x?.id) === String(step.id)) : -1) : step;
    if (k === -1 || node === null || typeof node !== "object" || UNSAFE.has(k) || !Object.hasOwn(node, k)) return { found: false };
    node = node[k];
  }
  return { found: true, value: node };
}

function setAt(root, ptr, value, remove = false, allowAdd = false) {
  if (!ptr.length) return root;
  const parent = ptr.slice(0, -1).reduce((n, step) => n[keyAt(n, step)], root), last = ptr.at(-1);
  if (remove) {
    const k = keyAt(parent, last);
    if (Array.isArray(parent)) parent.splice(k, 1); else delete parent[k];
  } else if (last && typeof last === "object" && Array.isArray(parent)) {
    const idx = parent.findIndex(x => String(x?.id) === String(last.id));
    if (idx !== -1) parent[idx] = value; else if (allowAdd) parent.push(value); else keyAt(parent, last);
  } else {
    parent[keyAt(parent, last, !allowAdd)] = value;
  }
  return root;
}

class ConflictStore {
  constructor(plugin) {
    Object.assign(this, { plugin, app: plugin.app, records: new Map(), files: new Map(), loaded: false, resolving: new Map(), runningLoad: null, queuedLoad: null, removedDuringLoad: null });
  }
  get folder() { return this.plugin.conflictFolder(); }
  load() {
    if (this.queuedLoad) return this.queuedLoad;
    const queued = (this.runningLoad || Promise.resolve()).then(() => {}, () => {}).then(() => {
      if (this.queuedLoad === queued) this.queuedLoad = null;
      const run = this.readRecords();
      this.runningLoad = run;
      return run.finally(() => { if (this.runningLoad === run) this.runningLoad = null; });
    });
    return this.queuedLoad = queued;
  }
  async readRecords() {
    const adapter = this.app.vault.adapter, next = new Map(), files = new Map(), removed = new Set();
    this.removedDuringLoad = removed;
    try {
      const folders = this.plugin.conflictFolders?.() || [this.folder];
      for (const dir of [this.folder, ...folders.filter(x => x !== this.folder)]) {
        let names = [];
        try { names = await adapter.exists(dir) ? (await adapter.list(dir)).files : []; } catch {}
        for (const f of names) {
          if (!f.endsWith(".json")) continue;
          let rec = null;
          try { rec = validRecord(JSON.parse(await adapter.read(f))); } catch {}
          if (rec && !next.has(rec.id)) { next.set(rec.id, rec); files.set(rec.id, f); }
        }
      }
    } finally { if (this.removedDuringLoad === removed) this.removedDuringLoad = null; }
    for (const id of removed) { next.delete(id); files.delete(id); }
    this.records = next; this.files = files; this.loaded = true;
  }
  list() { return [...this.records.values()].sort((a, b) => b.at - a.at); }
  get(id) { return this.records.get(id) || null; }
  summary(r) { return { id: r.id, path: r.path, line: r.line, from: r.from, to: r.to, quote: r.quote, logins: [...new Set([r.oursLogin, r.theirsLogin].filter(Boolean))], at: r.at, kind: r.kind, copyPath: r.copyPath }; }
  async deletePath(p) {
    if (!p) return;
    const f = this.app.vault.getAbstractFileByPath(p);
    if (f) await this.app.vault.delete(f);
    else if (typeof this.app.vault.adapter?.exists === "function" && await this.app.vault.adapter.exists(p)) await this.app.vault.adapter.remove(p);
  }
  async remove(rec) {
    await this.deletePath(this.files.get(rec.id) || `${this.folder}/${rec.id}.json`);
    this.records.delete(rec.id); this.files.delete(rec.id);
    this.removedDuringLoad?.add(rec.id);
  }
  async resolve(id, choice) {
    const run = (this.resolving.get(id) || Promise.resolve()).then(() => {}, () => {}).then(() => this.resolveLocked(id, choice));
    this.resolving.set(id, run);
    try { return await run; } finally { if (this.resolving.get(id) === run) this.resolving.delete(id); }
  }
  async jsonTheirs(rec) {
    if (rec.theirs !== "") {
      try { return { remove: false, value: JSON.parse(rec.theirs) }; }
      catch (err) { if (!rec.copyPath) throw err; }
    }
    if (!rec.copyPath) return { remove: true };
    const raw = await this.app.vault.adapter.read(rec.copyPath);
    const got = getAt(JSON.parse(raw), rec.pointer);
    return got.found ? { remove: false, value: got.value } : { remove: true };
  }
  async resolveLocked(id, choice) {
    const rec = this.get(id);
    if (!rec) throw new Error(t("This conflict was already resolved."));
    const recPath = this.files.get(rec.id) || `${this.folder}/${rec.id}.json`, adapter = this.app.vault.adapter;
    if (typeof adapter?.exists === "function" && !(await adapter.exists(recPath)) && !this.app.vault.getAbstractFileByPath(recPath)) {
      this.records.delete(id); this.files.delete(id);
      throw new Error(t("This conflict was already resolved."));
    }
    if (!["keep", "theirs", "both"].includes(choice)) throw new Error(t("Choose keep, theirs or both."));
    if (choice !== "keep") {
      const file = this.app.vault.getAbstractFileByPath(rec.path);
      if (rec.kind === "moved" || rec.kind === "special") throw new Error(t("Only one version of this file can stay."));
      if (rec.kind === "deleted") {
        if (choice !== "theirs") throw new Error(t("Only one version of this file can stay."));
        if (file?.extension !== undefined) await this.app.vault.delete(file);
        return this.remove(rec);
      }
      if (rec.kind === "binary") {
        const copy = rec.copyPath && this.app.vault.getAbstractFileByPath(rec.copyPath);
        if (!copy) throw new Error(t("The other version's copy is gone."));
        if (choice === "theirs") {
          const data = await this.app.vault.readBinary(copy);
          if (file) await this.app.vault.modifyBinary(file, data); else await this.app.vault.createBinary(rec.path, data);
          await this.app.vault.delete(copy);
        }
        return this.remove(rec);
      }
      if (!file || file.extension === undefined) throw new Error(t("The note {path} is unavailable. It may have been moved or deleted.", { path: rec.path }));
      if (rec.kind === "json") {
        if (choice !== "theirs" || !rec.pointer) throw new Error(t("Only one version of a setting can stay."));
        const target = await this.jsonTheirs(rec);
        await this.app.vault.process(file, raw => formatJson(setAt(JSON.parse(raw), rec.pointer, target.value, target.remove, !rec.ours), raw));
        if (rec.copyPath) await this.deletePath(rec.copyPath);
      } else {
        if (!rec.theirs && !rec.copyPath && choice === "both") throw new Error(t("The other version is empty."));
        if (!rec.theirs && rec.copyPath) throw new Error(t("The other version is too long to insert here. Compare it with the copy {path}.", { path: rec.copyPath }));
        await this.edit(file, rec, (text, at) => {
          if (choice === "theirs") return { from: at.from, to: at.to, insert: rec.theirs };
          const kept = text.slice(at.from, at.to), gap = kept.endsWith("\n\n") ? "" : kept.endsWith("\n") ? "\n" : "\n\n";
          return { from: at.to, to: at.to, insert: gap + rec.theirs + (rec.theirs.endsWith("\n") || text.slice(at.to).startsWith("\n") ? "" : "\n") };
        });
      }
    } else if (rec.kind !== "moved" && rec.copyPath) await this.deletePath(rec.copyPath);
    await this.remove(rec);
  }
  async edit(file, rec, change) {
    const view = this.app.workspace.getLeavesOfType("markdown").map(l => l.view).find(v => v?.file?.path === file.path && v.editor);
    const apply = raw => {
      const text = normalized(raw), at = locatePassage(raw, rec);
      if (!at) throw new Error(t("The passage changed since the conflict. Open the note and edit it by hand."));
      return { text, ...change(text, at) };
    };
    if (view) {
      const ed = view.editor, raw = ed.getValue(), res = apply(raw), shift = leadBom(raw);
      ed.replaceRange(res.insert, ed.offsetToPos(res.from + shift), ed.offsetToPos(res.to + shift));
      await view.save?.();
      return;
    }
    await this.app.vault.process(file, raw => {
      const res = apply(raw), next = res.text.slice(0, res.from) + res.insert + res.text.slice(res.to);
      return (leadBom(raw) ? "\uFEFF" : "") + (/\r\n/.test(raw) ? next.replace(/\n/g, "\r\n") : next);
    });
  }
}

class ConflictModal extends Modal {
  constructor(plugin, record) { super(plugin.app); this.plugin = plugin; this.record = record; }
  onOpen() {
    this.modalEl.classList.add("orbit-ui-modal", "orbit-sync-resolver");
    this.modalEl.setAttribute("aria-label", t("Sync conflict"));
    this.plugin.renderConflictInto(this.contentEl, this.record, { compact: false, onDone: () => window.setTimeout(() => this.close(), 600), onOpen: async () => { this.close(); await this.plugin.revealConflict(this.record); } });
  }
  onClose() { this.contentEl.replaceChildren(); }
}

module.exports = { ConflictStore, ConflictModal };
