"use strict";

const { Modal } = require("obsidian");
const { t } = require("../../orbit-core/runtime/i18n");
const { resolveAnchor, normalized } = require("../../orbit-collab-core/comment-anchor");
const { formatJson } = require("./merge");

const KINDS = new Set(["text", "frontmatter", "json", "binary", "deleted", "moved", "special"]);
const BYTE_ORDER_MARK = "\uFEFF";
const leadingMark = text => (text.charCodeAt(0) === 0xfeff ? 1 : 0);
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const str = value => (typeof value === "string" ? value : "");
function validRecord(value) {
  if (!value || typeof value !== "object" || value.schema !== 1 || !ID.test(value.id) || typeof value.path !== "string" || !value.path || !KINDS.has(value.kind)) return null;
  const number = key => (Number.isInteger(value[key]) && value[key] >= 0 ? value[key] : 0);
  return { schema: 1, id: value.id, path: value.path, kind: value.kind, at: Number(value.at) || 0, line: number("line"), from: number("from"), to: Math.max(number("from"), number("to")),
    quote: str(value.quote), prefix: str(value.prefix), suffix: str(value.suffix), base: str(value.base), ours: str(value.ours), theirs: str(value.theirs),
    oursLogin: str(value.oursLogin), theirsLogin: str(value.theirsLogin), copyPath: str(value.copyPath), pointer: Array.isArray(value.pointer) ? value.pointer : null,
    deletedBy: value.deletedBy === "ours" ? "ours" : "theirs" };
}
function locatePassage(raw, record) {
  const text = normalized(raw);
  if (record.quote.trim() && record.quote.length <= 4000) {
    try {
      const found = resolveAnchor({ kind: "range", path: record.path, documentKey: "", documentHash: "0".repeat(64), textHash: "0".repeat(64),
        from: record.from, to: record.to, quote: record.quote, prefix: record.prefix.slice(-64), suffix: record.suffix.slice(0, 64) }, raw, [], { strict: true });
      if (found.status === "attached") return { from: found.from, to: found.to };
    } catch {}
  }
  const unique = needle => { const at = text.indexOf(needle); return at >= 0 && text.indexOf(needle, at + 1) < 0 ? at : -1; };
  if (record.quote) { const at = unique(record.quote); return at >= 0 ? { from: at, to: at + record.quote.length } : null; }
  if (record.prefix || record.suffix) { const at = unique(record.prefix + record.suffix); return at >= 0 ? { from: at + record.prefix.length, to: at + record.prefix.length } : null; }
  return null;
}
const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);
function keyAt(parent, step) {
  const key = step && typeof step === "object" ? (Array.isArray(parent) ? parent.findIndex(item => String(item?.id) === String(step.id)) : -1) : step;
  if (key === -1 || parent === null || typeof parent !== "object" || UNSAFE_KEYS.has(key) || !Object.hasOwn(parent, key)) throw new Error(t("The changed value is no longer in the file. Open it and edit it by hand."));
  return key;
}
function setAt(root, pointer, value) {
  if (!pointer.length) return root;
  const parent = pointer.slice(0, -1).reduce((node, step) => node[keyAt(node, step)], root);
  parent[keyAt(parent, pointer.at(-1))] = value;
  return root;
}

class ConflictStore {
  constructor(plugin) {
    this.plugin = plugin; this.app = plugin.app; this.records = new Map(); this.files = new Map(); this.loaded = false; this.resolving = new Map();
    this.runningLoad = null; this.queuedLoad = null; this.removedDuringLoad = null;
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
    this.queuedLoad = queued;
    return queued;
  }
  async readRecords() {
    const adapter = this.app.vault.adapter, next = new Map(), files = new Map(), removed = new Set();
    this.removedDuringLoad = removed;
    try {
      const folders = this.plugin.conflictFolders?.() || [this.folder];
      for (const folder of [this.folder, ...folders.filter(item => item !== this.folder)]) {
        let names = [];
        try { names = await adapter.exists(folder) ? (await adapter.list(folder)).files : []; } catch { names = []; }
        for (const file of names) {
          if (!file.endsWith(".json")) continue;
          let record = null;
          try { record = validRecord(JSON.parse(await adapter.read(file))); } catch { record = null; }
          if (record && !next.has(record.id)) { next.set(record.id, record); files.set(record.id, file); }
        }
      }
    } finally { if (this.removedDuringLoad === removed) this.removedDuringLoad = null; }
    for (const id of removed) { next.delete(id); files.delete(id); }
    this.records = next; this.files = files; this.loaded = true;
  }
  list() { return [...this.records.values()].sort((a, b) => b.at - a.at); }
  get(id) { return this.records.get(id) || null; }
  summary(record) {
    return { id: record.id, path: record.path, line: record.line, from: record.from, to: record.to, quote: record.quote,
      logins: [...new Set([record.oursLogin, record.theirsLogin].filter(Boolean))], at: record.at, kind: record.kind, copyPath: record.copyPath };
  }
  async remove(record) {
    const path = this.files.get(record.id) || `${this.folder}/${record.id}.json`, file = this.app.vault.getAbstractFileByPath(path);
    if (file) await this.app.vault.delete(file); else if (await this.app.vault.adapter.exists(path)) await this.app.vault.adapter.remove(path);
    this.records.delete(record.id);
    this.removedDuringLoad?.add(record.id);
  }
  async removeCopy(record) {
    if (!record.copyPath) return;
    const copy = this.app.vault.getAbstractFileByPath(record.copyPath);
    if (copy) await this.app.vault.delete(copy);
    else if (typeof this.app.vault.adapter?.exists === "function" && await this.app.vault.adapter.exists(record.copyPath)) await this.app.vault.adapter.remove(record.copyPath);
  }
  async resolve(id, choice) {
    const previous = this.resolving.get(id) || Promise.resolve();
    const run = previous.then(() => {}, () => {}).then(() => this.resolveLocked(id, choice));
    this.resolving.set(id, run);
    try { return await run; }
    finally { if (this.resolving.get(id) === run) this.resolving.delete(id); }
  }
  async resolveLocked(id, choice) {
    const record = this.get(id);
    if (!record) throw new Error(t("This conflict was already resolved."));
    const recordPath = this.files.get(record.id) || `${this.folder}/${record.id}.json`;
    const adapter = this.app.vault.adapter;
    if (typeof adapter?.exists === "function" && !(await adapter.exists(recordPath)) && !this.app.vault.getAbstractFileByPath(recordPath)) {
      this.records.delete(id);
      throw new Error(t("This conflict was already resolved."));
    }
    if (!["keep", "theirs", "both"].includes(choice)) throw new Error(t("Choose keep, theirs or both."));
    if (choice !== "keep") {
      const file = this.app.vault.getAbstractFileByPath(record.path);
      if (record.kind === "moved" || record.kind === "special") throw new Error(t("Only one version of this file can stay."));
      if (record.kind === "deleted") {
        if (choice !== "theirs") throw new Error(t("Only one version of this file can stay."));
        if (file && file.extension !== undefined) await this.app.vault.delete(file);
        await this.remove(record); return;
      }
      if (record.kind === "binary") {
        const copy = record.copyPath && this.app.vault.getAbstractFileByPath(record.copyPath);
        if (!copy) throw new Error(t("The other version's copy is gone."));
        if (choice === "theirs") {
          const data = await this.app.vault.readBinary(copy);
          if (file) await this.app.vault.modifyBinary(file, data); else await this.app.vault.createBinary(record.path, data);
          await this.app.vault.delete(copy);
        }
        await this.remove(record); return;
      }
      if (!file || file.extension === undefined) throw new Error(t("The note {path} is unavailable. It may have been moved or deleted.", { path: record.path }));
      if (record.kind === "json") {
        if (choice !== "theirs" || !record.pointer) throw new Error(t("Only one version of a setting can stay."));
        await this.app.vault.process(file, raw => formatJson(setAt(JSON.parse(raw), record.pointer, JSON.parse(record.theirs)), raw));
      } else {
        if (!record.theirs && !record.copyPath && choice === "both") throw new Error(t("The other version is empty."));
        if (!record.theirs && record.copyPath) throw new Error(t("The other version is too long to insert here. Compare it with the copy {path}.", { path: record.copyPath }));
        await this.edit(file, record, (text, at) => {
          if (choice === "theirs") return { from: at.from, to: at.to, insert: record.theirs };
          const kept = text.slice(at.from, at.to), gap = kept.endsWith("\n\n") ? "" : kept.endsWith("\n") ? "\n" : "\n\n";
          return { from: at.to, to: at.to, insert: gap + record.theirs + (record.theirs.endsWith("\n") || text.slice(at.to).startsWith("\n") ? "" : "\n") };
        });
      }
    } else if (record.kind !== "moved" && record.copyPath) await this.removeCopy(record);
    await this.remove(record);
  }
  async edit(file, record, change) {
    const view = this.app.workspace.getLeavesOfType("markdown").map(leaf => leaf.view).find(item => item?.file?.path === file.path && item.editor);
    const apply = raw => {
      const text = normalized(raw), at = locatePassage(raw, record);
      if (!at) throw new Error(t("The passage changed since the conflict. Open the note and edit it by hand."));
      return { text, ...change(text, at) };
    };
    if (view) {
      const editor = view.editor, raw = editor.getValue(), result = apply(raw), shift = leadingMark(raw);
      editor.replaceRange(result.insert, editor.offsetToPos(result.from + shift), editor.offsetToPos(result.to + shift));
      await view.save?.();
      return;
    }
    await this.app.vault.process(file, raw => {
      const crlf = /\r\n/.test(raw), result = apply(raw), next = result.text.slice(0, result.from) + result.insert + result.text.slice(result.to);
      return (leadingMark(raw) ? BYTE_ORDER_MARK : "") + (crlf ? next.replace(/\n/g, "\r\n") : next);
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
